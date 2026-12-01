import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import {
  Plus,
  ArrowLeft,
  ArrowRight,
  Check,
  Calendar,
  ExternalLink,
  Search,
  Eye,
  EyeOff,
  X,
  GripVertical,
} from 'lucide-react';
import { api } from '../api/client';
import type { TaskColumnStatus, TaskItem, TaskPriority } from '../../../shared/types';

interface KanbanViewProps {
  refreshKey: number;
  onOpenFile: (path: string, line?: number) => void;
}

const ALL_COLUMNS: { id: TaskColumnStatus; title: string; color: string; emptyText: string }[] = [
  { id: 'todo', title: 'Do zrobienia', color: '#7f6df2', emptyText: 'Brak zadań do zrobienia' },
  { id: 'in_progress', title: 'W trakcie', color: '#f59e0b', emptyText: 'Przeciągnij tutaj zadanie, nad którym pracujesz' },
  { id: 'done', title: 'Zrobione', color: '#34d399', emptyText: 'Brak ukończonych zadań' },
];

export const KanbanView: React.FC<KanbanViewProps> = ({ refreshKey, onOpenFile }) => {
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [scope, setScope] = useState<'lista' | 'all'>('lista');
  const [hideDone, setHideDone] = useState(true); // Default ON per user request!
  const [showAddForm, setShowAddForm] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [filterText, setFilterText] = useState('');
  const [mobileCol, setMobileCol] = useState<TaskColumnStatus>('todo');

  // Undo toast when completing a task while hideDone is active
  const [undoToast, setUndoToast] = useState<{ task: TaskItem; prevStatus: TaskColumnStatus } | null>(null);
  const undoTimerRef = useRef<number | null>(null);

  // Instant zero-delay Pointer Drag state (works smoothly on Desktop + Tablet + Phone!)
  const [pointerDrag, setPointerDrag] = useState<{
    task: TaskItem;
    startX: number;
    startY: number;
    x: number;
    y: number;
    active: boolean;
    overCol: TaskColumnStatus | null;
  } | null>(null);

  // Add form state
  const [newText, setNewText] = useState('');
  const [newDue, setNewDue] = useState('');
  const [newPriority, setNewPriority] = useState<TaskPriority>('normal');
  const [newStatus, setNewStatus] = useState<TaskColumnStatus>('todo');
  const [editingDueId, setEditingDueId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const query =
      scope === 'lista'
        ? 'path includes Notatki dzienne/Lista Zadań.md\nsort by priority\nsort by due'
        : 'sort by priority\nsort by due';
    try {
      const res = await api.queryTasks(query);
      setTasks(res.tasks);
    } catch {
      // ignore
    }
  }, [scope]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const visibleColumns = ALL_COLUMNS;

  const filteredTasks = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return tasks;
    return tasks.filter(
      (t) => t.text.toLowerCase().includes(q) || t.path.toLowerCase().includes(q),
    );
  }, [tasks, filterText]);

  const byColumn = useMemo(() => {
    const map: Record<TaskColumnStatus, TaskItem[]> = { todo: [], in_progress: [], done: [] };
    for (const t of filteredTasks) {
      map[t.status || (t.done ? 'done' : 'todo')].push(t);
    }
    return map;
  }, [filteredTasks]);

  // 0ms optimistic move — feels instantaneous!
  const moveTask = useCallback(
    (task: TaskItem, target: TaskColumnStatus) => {
      const prevStatus = task.status || (task.done ? 'done' : 'todo');
      if (prevStatus === target) return;

      setTasks((prev) =>
        prev.map((t) =>
          t.id === task.id ? { ...t, status: target, done: target === 'done' } : t,
        ),
      );

      if (target === 'done' && hideDone) {
        if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
        setUndoToast({ task, prevStatus });
        undoTimerRef.current = window.setTimeout(() => setUndoToast(null), 4500);
      }

      api.setTaskStatus(task.path, task.line, target).catch(() => load());
    },
    [hideDone, load],
  );

  // Pointer-events instant drag listeners (5px threshold — ZERO hold delay!)
  useEffect(() => {
    if (!pointerDrag) return;

    const findColumnAt = (clientX: number, clientY: number): TaskColumnStatus | null => {
      const els = document.elementsFromPoint(clientX, clientY);
      for (const el of els) {
        const colAttr = (el as HTMLElement).closest?.('[data-kanban-col]')?.getAttribute('data-kanban-col');
        if (colAttr === 'todo' || colAttr === 'in_progress' || colAttr === 'done') {
          return colAttr;
        }
      }
      return null;
    };

    const onMove = (e: PointerEvent) => {
      const dx = e.clientX - pointerDrag.startX;
      const dy = e.clientY - pointerDrag.startY;
      const movedEnough = pointerDrag.active || Math.hypot(dx, dy) > 5;
      if (!movedEnough) return;
      e.preventDefault();
      const overCol = findColumnAt(e.clientX, e.clientY);
      setPointerDrag((prev) =>
        prev ? { ...prev, x: e.clientX, y: e.clientY, active: true, overCol } : null,
      );
    };

    const onUp = (e: PointerEvent) => {
      if (pointerDrag.active) {
        const dropCol = findColumnAt(e.clientX, e.clientY);
        if (dropCol && dropCol !== pointerDrag.task.status) {
          moveTask(pointerDrag.task, dropCol);
        }
      }
      setPointerDrag(null);
    };

    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [pointerDrag, moveTask]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newText.trim()) return;
    await api.addTask({
      path: 'Notatki dzienne/Lista Zadań.md',
      text: newText.trim(),
      due: newDue || undefined,
      priority: newPriority,
      status: newStatus,
    });
    setNewText('');
    setNewDue('');
    setNewPriority('normal');
    setShowAddForm(false);
    await load();
  };

  const cyclePriority = async (task: TaskItem) => {
    const order: TaskPriority[] = ['normal', 'high', 'medium', 'low'];
    const next = order[(order.indexOf(task.priority) + 1) % order.length];
    setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, priority: next } : t)));
    api.updateTask({ path: task.path, line: task.line, priority: next }).catch(() => load());
  };

  const updateDue = async (task: TaskItem, dateVal: string) => {
    setEditingDueId(null);
    setTasks((prev) =>
      prev.map((t) => (t.id === task.id ? { ...t, due: dateVal || undefined } : t)),
    );
    api.updateTask({ path: task.path, line: task.line, due: dateVal || null }).catch(() => load());
  };

  return (
    <div className="kanban-page">
      {/* Compact Single-Row Top Bar */}
      <div className="kanban-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>Kanban</h2>
          <div className="segmented-control">
            <button className={scope === 'lista' ? 'active' : ''} onClick={() => setScope('lista')}>
              Lista
            </button>
            <button className={scope === 'all' ? 'active' : ''} onClick={() => setScope('all')}>
              Wszystko
            </button>
          </div>
          <button
            className={`btn ${hideDone ? '' : 'btn-accent'}`}
            style={{ padding: '5px 9px', fontSize: 12 }}
            onClick={() => setHideDone((v) => !v)}
            title="Przełącz widoczność ukończonych zadań"
          >
            {hideDone ? <EyeOff size={13} /> : <Eye size={13} />}
            {hideDone ? `Zrobione (${byColumn.done.length})` : 'Ukryj zrobione'}
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            className={`icon-btn ${showSearch ? 'active' : ''}`}
            onClick={() => setShowSearch((v) => !v)}
            title="Filtruj zadania"
          >
            <Search size={15} />
          </button>
          <button
            className={`btn ${showAddForm ? '' : 'btn-accent'}`}
            style={{ padding: '6px 11px', fontSize: 12.5 }}
            onClick={() => setShowAddForm((v) => !v)}
          >
            {showAddForm ? <X size={14} /> : <Plus size={14} />}
            {showAddForm ? 'Zamknij' : 'Dodaj'}
          </button>
        </div>
      </div>

      {/* Collapsible Search */}
      {showSearch && (
        <div className="search-input-box" style={{ margin: 0 }}>
          <Search size={14} color="var(--text-faint)" />
          <input
            autoFocus
            placeholder="Filtruj zadania..."
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
          />
          {filterText && (
            <button className="icon-btn" onClick={() => setFilterText('')}>
              <X size={12} />
            </button>
          )}
        </div>
      )}

      {/* Collapsible Add Form (saves huge vertical space on phone & tablet!) */}
      {showAddForm && (
        <form className="kanban-add-bar" onSubmit={handleAdd}>
          <input
            autoFocus
            className="property-input"
            style={{ flex: '2 1 200px', padding: '8px 10px', fontSize: 14 }}
            placeholder="Treść nowego zadania..."
            value={newText}
            onChange={(e) => setNewText(e.target.value)}
          />
          <select
            className="property-input"
            style={{ width: 122, padding: '7px 6px' }}
            value={newStatus}
            onChange={(e) => setNewStatus(e.target.value as TaskColumnStatus)}
          >
            <option value="todo">Do zrobienia</option>
            <option value="in_progress">W trakcie</option>
          </select>
          <input
            type="date"
            className="property-input"
            style={{ width: 136, padding: '7px 6px' }}
            value={newDue}
            onChange={(e) => setNewDue(e.target.value)}
          />
          <select
            className="property-input"
            style={{ width: 102, padding: '7px 6px' }}
            value={newPriority}
            onChange={(e) => setNewPriority(e.target.value as TaskPriority)}
          >
            <option value="normal">Normalny</option>
            <option value="high">⏫ Wysoki</option>
            <option value="medium">🔼 Średni</option>
            <option value="low">🔽 Niski</option>
          </select>
          <button className="btn btn-accent" type="submit" style={{ padding: '7px 14px' }}>
            <Plus size={14} /> Dodaj
          </button>
        </form>
      )}

      {/* Mobile Column Switcher Tabs (clean 2 or 3 tabs on phone <= 760px) */}
      <div
        className="kanban-mobile-tabs"
        style={{ gridTemplateColumns: `repeat(${visibleColumns.length}, 1fr)` }}
      >
        {visibleColumns.map((col) => (
          <button
            key={col.id}
            data-kanban-col={col.id}
            className={`kanban-mobile-tab ${mobileCol === col.id ? 'active' : ''}`}
            style={{
              borderBottomColor: mobileCol === col.id ? col.color : 'transparent',
            }}
            onClick={() => setMobileCol(col.id)}
          >
            <span>{col.title}</span>
            {!(col.id === 'done' && hideDone) && (
              <span className="kanban-count-badge">{byColumn[col.id].length}</span>
            )}
          </button>
        ))}
      </div>

      {/* 3-Column Board (always shows Do zrobienia | W trakcie | Zrobione!) */}
      <div
        className="kanban-board"
        style={{
          gridTemplateColumns:
            window.innerWidth > 760
              ? `repeat(3, minmax(220px, 1fr))`
              : undefined,
        }}
      >
        {visibleColumns.map((col) => {
          const allColItems = byColumn[col.id];
          const isHiddenDoneCol = col.id === 'done' && hideDone;
          const items = isHiddenDoneCol ? [] : allColItems;
          const isOver = pointerDrag?.active && pointerDrag.overCol === col.id;
          return (
            <div
              key={col.id}
              data-kanban-col={col.id}
              className={`kanban-column ${mobileCol === col.id ? 'mobile-visible' : ''} ${
                isOver ? 'drag-over' : ''
              }`}
            >
              <div className="kanban-col-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ width: 10, height: 10, borderRadius: '50%', background: col.color }} />
                  <strong>{col.title}</strong>
                </div>
                {!isHiddenDoneCol && <span className="kanban-count-badge">{allColItems.length}</span>}
              </div>

              <div className="kanban-col-body">
                {isHiddenDoneCol ? (
                  <div className="kanban-empty" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, paddingTop: 40 }}>
                    <Check size={22} color="#34d399" style={{ opacity: 0.65 }} />
                    <div>Przeciągnij tutaj, aby zakończyć</div>
                  </div>
                ) : items.length === 0 ? (
                  <div className="kanban-empty">{col.emptyText}</div>
                ) : (
                  items.map((task) => {
                    const shortFile = task.path.split('/').pop()?.replace(/\.md$/i, '') || task.path;
                    const isBeingDragged = pointerDrag?.active && pointerDrag.task.id === task.id;
                    const prioLabel =
                      task.priority === 'highest'
                        ? '🔺 Krytyczny'
                        : task.priority === 'high'
                          ? '⏫ Wysoki'
                          : task.priority === 'medium'
                            ? '🔼 Średni'
                            : task.priority === 'low'
                              ? '🔽 Niski'
                              : 'Priorytet';

                    return (
                      <div
                        key={task.id}
                        className={`kanban-card ${task.done ? 'is-done' : ''} ${
                          isBeingDragged ? 'is-dragging' : ''
                        }`}
                        onPointerDown={(e) => {
                          if ((e.target as HTMLElement).closest('button, input, a, select')) return;
                          if (e.button !== 0 && e.pointerType === 'mouse') return;
                          setPointerDrag({
                            task,
                            startX: e.clientX,
                            startY: e.clientY,
                            x: e.clientX,
                            y: e.clientY,
                            active: false,
                            overCol: null,
                          });
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
                          <span
                            className="kanban-drag-handle"
                            style={{ touchAction: 'none', cursor: 'grab', color: 'var(--text-faint)', paddingTop: 2 }}
                            title="Przeciągnij natychmiast"
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              setPointerDrag({
                                task,
                                startX: e.clientX,
                                startY: e.clientY,
                                x: e.clientX,
                                y: e.clientY,
                                active: true,
                                overCol: col.id,
                              });
                            }}
                          >
                            <GripVertical size={15} />
                          </span>
                          <div className="kanban-card-text" style={{ flex: 1 }}>
                            {task.text}
                          </div>
                        </div>

                        <div className="kanban-card-meta">
                          <button className="kanban-chip" onClick={() => cyclePriority(task)}>
                            {prioLabel}
                          </button>

                          {editingDueId === task.id ? (
                            <input
                              type="date"
                              autoFocus
                              className="property-input"
                              style={{ width: 130, padding: '2px 5px', fontSize: 11.5 }}
                              defaultValue={task.due || ''}
                              onBlur={(e) => updateDue(task, e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  updateDue(task, (e.target as HTMLInputElement).value);
                                }
                              }}
                            />
                          ) : (
                            <button className="kanban-chip" onClick={() => setEditingDueId(task.id)}>
                              <Calendar size={11} /> {task.due || 'Termin'}
                            </button>
                          )}

                          <button
                            className="kanban-chip"
                            onClick={() => onOpenFile(task.path, task.line)}
                          >
                            <ExternalLink size={11} /> {shortFile}
                          </button>
                        </div>

                        <div className="kanban-card-actions">
                          {col.id !== 'todo' && (
                            <button
                              className="kanban-move-btn"
                              onClick={() =>
                                moveTask(task, col.id === 'done' ? 'in_progress' : 'todo')
                              }
                            >
                              <ArrowLeft size={14} />{' '}
                              {col.id === 'done' ? 'W trakcie' : 'Do zrobienia'}
                            </button>
                          )}
                          {col.id === 'todo' && (
                            <button
                              className="kanban-move-btn"
                              onClick={() => moveTask(task, 'in_progress')}
                            >
                              W trakcie <ArrowRight size={14} />
                            </button>
                          )}
                          {col.id !== 'done' && (
                            <button
                              className="kanban-move-btn done-btn"
                              onClick={() => moveTask(task, 'done')}
                            >
                              <Check size={14} /> Zrobione
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Floating Smooth Drag Ghost */}
      {pointerDrag?.active && (() => {
        const cssZoom = parseFloat(document.documentElement.style.zoom || '1') || 1;
        return (
          <div
            className="kanban-drag-ghost"
            style={{
              left: pointerDrag.x / cssZoom - 120,
              top: pointerDrag.y / cssZoom - 24,
            }}
          >
            {pointerDrag.task.text.slice(0, 90)}
          </div>
        );
      })()}

      {/* Undo Toast when task completes & hides */}
      {undoToast && (
        <div className="kanban-undo-toast">
          <span>Zadanie oznaczone jako Zrobione</span>
          <button
            className="btn btn-accent"
            style={{ padding: '4px 10px', fontSize: 12 }}
            onClick={() => {
              moveTask(undoToast.task, undoToast.prevStatus);
              setUndoToast(null);
            }}
          >
            Cofnij
          </button>
        </div>
      )}
    </div>
  );
};
