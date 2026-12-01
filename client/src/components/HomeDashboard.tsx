import React, { useEffect, useState, useCallback } from 'react';
import {
  Kanban,
  CalendarDays,
  Sun,
  TrendingUp,
  Sparkles,
  Network,
  HardDrive,
  Plus,
  Search,
  Clock,
  CheckCircle2,
  Wifi,
  WifiOff,
  ArrowRight,
  BookOpen,
  Eye,
  EyeOff,
} from 'lucide-react';
import { api, type DashboardPayload } from '../api/client';
import type { OfflineStatus } from '../offline/offlineStore';
import type { TaskItem, TaskPriority } from '../../../shared/types';

interface HomeDashboardProps {
  refreshKey: number;
  wsConnected: boolean;
  offlineStatus: OfflineStatus;
  onOpenFile: (path: string, line?: number) => void;
  onOpenKanban: () => void;
  onOpenCalendar: () => void;
  onOpenGraph: () => void;
  onOpenAi: () => void;
  onOpenBackups: () => void;
  onOpenDailyNote: () => void;
  onQuickSwitcher: () => void;
  onNewNote: () => void;
}

function formatRelTime(ts: number): string {
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return 'przed chwilą';
  if (diffMin < 60) return `${diffMin} min temu`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `${diffH} godz. temu`;
  const diffD = Math.floor(diffH / 24);
  if (diffD === 1) return 'wczoraj';
  if (diffD < 7) return `${diffD} dni temu`;
  return new Date(ts).toLocaleDateString('pl-PL');
}

export const HomeDashboard: React.FC<HomeDashboardProps> = ({
  refreshKey,
  wsConnected,
  offlineStatus,
  onOpenFile,
  onOpenKanban,
  onOpenCalendar,
  onOpenGraph,
  onOpenAi,
  onOpenBackups,
  onOpenDailyNote,
  onQuickSwitcher,
  onNewNote,
}) => {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [newTaskText, setNewTaskText] = useState('');
  const [newTaskDue, setNewTaskDue] = useState('');
  const [newTaskPriority, setNewTaskPriority] = useState<TaskPriority>('normal');
  const [adding, setAdding] = useState(false);
  const [showDoneTasks, setShowDoneTasks] = useState(false);
  const [doneListaTasks, setDoneListaTasks] = useState<TaskItem[]>([]);

  const load = useCallback(() => {
    api.getDashboard().then(setData).catch(() => {});
    if (showDoneTasks) {
      api
        .queryTasks('path includes Notatki dzienne/Lista Zadań.md\ndone')
        .then((r) => setDoneListaTasks(r.tasks))
        .catch(() => {});
    }
  }, [showDoneTasks]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskText.trim() || adding) return;
    setAdding(true);
    try {
      await api.addTask({
        text: newTaskText.trim(),
        due: newTaskDue || undefined,
        priority: newTaskPriority,
      });
      setNewTaskText('');
      setNewTaskDue('');
      setNewTaskPriority('normal');
      load();
    } finally {
      setAdding(false);
    }
  };

  const todayLabel = new Date().toLocaleDateString('pl-PL', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  return (
    <div className="dashboard-page">
      <div className="dashboard-inner">
        {/* Hero Header */}
        <header className="dashboard-hero">
          <div>
            <div className="dashboard-date">{todayLabel}</div>
            <h1 className="dashboard-title">Kajet — Twój Kokpit</h1>
          </div>
          <div className="dashboard-status-pills">
            <button
              className={`dash-pill ${wsConnected ? 'online' : 'offline'}`}
              onClick={onOpenBackups}
              title="Status offline i kopii zapasowych"
            >
              {wsConnected ? <Wifi size={14} /> : <WifiOff size={14} />}
              {wsConnected
                ? `Online · Offline cache: ${offlineStatus.cachedFilesCount}`
                : `Tryb Offline (${offlineStatus.pendingCount} w kolejce)`}
            </button>
            <button className="btn" onClick={onQuickSwitcher}>
              <Search size={14} /> Szukaj (Ctrl+O)
            </button>
            <button className="btn btn-accent" onClick={onNewNote}>
              <Plus size={14} /> Nowa notatka
            </button>
          </div>
        </header>

        {/* Primary Interactive Action Tiles (Touch-Friendly!) */}
        <section className="dashboard-actions-grid">
          <button className="dash-card dash-card-accent" onClick={onOpenKanban}>
            <div className="dash-card-icon"><Kanban size={22} /></div>
            <div className="dash-card-body">
              <div className="dash-card-title">Tablica Kanban</div>
              <div className="dash-card-sub">
                {data ? `${data.openListaTasks.length} otwartych · ${data.inProgressCount} w trakcie` : 'Zarządzaj zadaniami'}
              </div>
            </div>
            <ArrowRight size={16} className="dash-card-arrow" />
          </button>

          <button className="dash-card" onClick={onOpenCalendar}>
            <div className="dash-card-icon" style={{ color: '#38bdf8' }}><CalendarDays size={22} /></div>
            <div className="dash-card-body">
              <div className="dash-card-title">Kalendarz</div>
              <div className="dash-card-sub">Przeglądy dnia, rynku i terminy</div>
            </div>
            <ArrowRight size={16} className="dash-card-arrow" />
          </button>

          <button
            className="dash-card"
            onClick={() =>
              data?.latestDaily ? onOpenFile(data.latestDaily.path) : onOpenDailyNote()
            }
          >
            <div className="dash-card-icon" style={{ color: '#f59e0b' }}><Sun size={22} /></div>
            <div className="dash-card-body">
              <div className="dash-card-title">Ostatnia notatka dnia</div>
              <div className="dash-card-sub">
                {data?.latestDaily ? data.latestDaily.date : 'Utwórz dzisiejszą notatkę'}
              </div>
            </div>
            <ArrowRight size={16} className="dash-card-arrow" />
          </button>

          <button
            className="dash-card"
            onClick={() =>
              data?.latestMarket ? onOpenFile(data.latestMarket.path) : onOpenFile('Finanse/Stan konta.md')
            }
          >
            <div className="dash-card-icon" style={{ color: '#34d399' }}><TrendingUp size={22} /></div>
            <div className="dash-card-body">
              <div className="dash-card-title">Ostatni przegląd rynku</div>
              <div className="dash-card-sub">
                {data?.latestMarket ? data.latestMarket.date : 'Rynek i finanse'}
              </div>
            </div>
            <ArrowRight size={16} className="dash-card-arrow" />
          </button>

          <button className="dash-card" onClick={onOpenAi}>
            <div className="dash-card-icon" style={{ color: '#c084fc' }}><Sparkles size={22} /></div>
            <div className="dash-card-body">
              <div className="dash-card-title">Asystent AI (Codex)</div>
              <div className="dash-card-sub">Rozmawiaj ze swoim sejfem</div>
            </div>
            <ArrowRight size={16} className="dash-card-arrow" />
          </button>

          <button className="dash-card" onClick={onOpenGraph}>
            <div className="dash-card-icon" style={{ color: '#f472b6' }}><Network size={22} /></div>
            <div className="dash-card-body">
              <div className="dash-card-title">Graf wiedzy</div>
              <div className="dash-card-sub">
                {data ? `${data.stats.markdownFiles} notatek · ${data.stats.totalTags} tagów` : 'Mapa połączeń'}
              </div>
            </div>
            <ArrowRight size={16} className="dash-card-arrow" />
          </button>

          <button className="dash-card" onClick={onOpenBackups}>
            <div className="dash-card-icon" style={{ color: '#2dd4bf' }}><HardDrive size={22} /></div>
            <div className="dash-card-body">
              <div className="dash-card-title">Kopie, Offline & Kosz</div>
              <div className="dash-card-sub">
                {data ? `${data.backupsCount} kopii ZIP · ${offlineStatus.cachedFilesCount} offline` : 'Zarządzaj kopiami'}
              </div>
            </div>
            <ArrowRight size={16} className="dash-card-arrow" />
          </button>
        </section>

        {/* Two-column lower section: Tasks + Recent Notes */}
        <div className="dashboard-columns">
          {/* Open Tasks + Quick Add */}
          <section className="dash-panel">
            <div className="dash-panel-header">
              <h2><CheckCircle2 size={17} /> Zadania</h2>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  className={`btn ${showDoneTasks ? 'btn-accent' : ''}`}
                  style={{ padding: '4px 9px', fontSize: 12 }}
                  onClick={() => setShowDoneTasks((v) => !v)}
                  title="Pokaż lub ukryj zrobione zadania"
                >
                  {showDoneTasks ? <Eye size={12} /> : <EyeOff size={12} />}
                  {showDoneTasks ? 'Ukryj zrobione' : 'Zrobione'}
                </button>
                <button className="btn" style={{ padding: '4px 9px', fontSize: 12 }} onClick={onOpenKanban}>
                  Kanban
                </button>
                <button
                  className="btn"
                  style={{ padding: '4px 9px', fontSize: 12 }}
                  onClick={() => onOpenFile('Notatki dzienne/Lista Zadań.md')}
                >
                  Plik .md
                </button>
              </div>
            </div>

            <form className="dash-quick-task" onSubmit={handleAddTask}>
              <input
                className="property-input"
                style={{ flex: 1, padding: '8px 10px', fontSize: 13.5 }}
                placeholder="+ Dodaj szybkie zadanie do Listy Zadań..."
                value={newTaskText}
                onChange={(e) => setNewTaskText(e.target.value)}
              />
              <input
                type="date"
                className="property-input"
                style={{ width: 135, padding: '7px 8px' }}
                value={newTaskDue}
                onChange={(e) => setNewTaskDue(e.target.value)}
                title="Termin (opcjonalnie)"
              />
              <select
                className="property-input"
                style={{ width: 96, padding: '7px 6px' }}
                value={newTaskPriority}
                onChange={(e) => setNewTaskPriority(e.target.value as TaskPriority)}
              >
                <option value="normal">Normalny</option>
                <option value="high">⏫ Wysoki</option>
                <option value="medium">🔼 Średni</option>
                <option value="low">🔽 Niski</option>
              </select>
              <button className="btn btn-accent" type="submit" disabled={adding}>
                <Plus size={15} /> Dodaj
              </button>
            </form>

            <div className="dash-task-list">
              {(!data || data.openListaTasks.length === 0) && (!showDoneTasks || doneListaTasks.length === 0) ? (
                <div style={{ padding: 14, color: 'var(--text-faint)', fontSize: 13 }}>
                  Czysto — brak otwartych zadań.
                </div>
              ) : (
                <>
                  {data?.openListaTasks.map((t) => (
                    <div className="dash-task-row" key={t.id}>
                      <input
                        type="checkbox"
                        className="task-checkbox"
                        checked={t.done}
                        onChange={async () => {
                          await api.toggleTask(t.path, t.line, true);
                          load();
                        }}
                      />
                      <span
                        className="dash-task-text"
                        onClick={() => onOpenFile(t.path, t.line)}
                      >
                        {t.status === 'in_progress' && (
                          <span className="dash-badge-progress">W trakcie</span>
                        )}
                        {t.text}
                      </span>
                    </div>
                  ))}
                  {showDoneTasks &&
                    doneListaTasks.map((t) => (
                      <div className="dash-task-row" key={t.id} style={{ opacity: 0.65 }}>
                        <input
                          type="checkbox"
                          className="task-checkbox"
                          checked={t.done}
                          onChange={async () => {
                            await api.toggleTask(t.path, t.line, true);
                            load();
                          }}
                        />
                        <span
                          className="dash-task-text task-done-text"
                          onClick={() => onOpenFile(t.path, t.line)}
                        >
                          {t.text}
                        </span>
                      </div>
                    ))}
                </>
              )}
            </div>
          </section>

          {/* Recent Notes & Quick Shortcuts */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <section className="dash-panel">
              <div className="dash-panel-header">
                <h2><Clock size={17} /> Ostatnio edytowane</h2>
                <button className="btn" style={{ padding: '4px 9px', fontSize: 12 }} onClick={onOpenDailyNote}>
                  Dzisiejszy przegląd
                </button>
              </div>
              <div className="dash-recent-list">
                {data?.recentNotes.map((n) => (
                  <button
                    key={n.path}
                    className="dash-recent-row"
                    onClick={() => onOpenFile(n.path)}
                  >
                    <div style={{ minWidth: 0, textAlign: 'left' }}>
                      <div className="dash-recent-name">{n.name}</div>
                      {n.folder && <div className="dash-recent-folder">{n.folder}</div>}
                    </div>
                    <span className="dash-recent-time">{formatRelTime(n.mtime)}</span>
                  </button>
                ))}
              </div>
            </section>

            <section className="dash-panel">
              <div className="dash-panel-header">
                <h2><BookOpen size={17} /> Szybkie skróty</h2>
              </div>
              <div className="dash-shortcuts">
                {[
                  ['👤 Profil', 'Informacje o mnie/Profil użytkownika.md'],
                  ['💼 Działalność', 'Działalność/Agent księgowy.md'],
                  ['📈 Strategia', 'Informacje o mnie/Strategia, kariera i finanse.md'],
                  ['📚 Lektury', 'Książki/Lista lektur.md'],
                  ['🇬🇧 Słówka', 'Notatki dzienne/Słówka angielski biznesowy.md'],
                  ['💭 Luźne myśli', 'Działalność/Loose thoughts.md'],
                  ['🎂 Urodziny', 'Notatki dzienne/Urodziny.md'],
                ].map(([label, p]) => (
                  <button
                    key={p}
                    className="btn"
                    style={{ fontSize: 12.5, padding: '6px 11px' }}
                    onClick={() => onOpenFile(p)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
};
