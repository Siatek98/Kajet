import React, { useEffect, useState, useCallback } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Sun,
  TrendingUp,
  Plus,
  CheckCircle2,
  Calendar as CalendarIcon,
  Eye,
  EyeOff,
} from 'lucide-react';
import { api, type CalendarPayload } from '../api/client';

interface CalendarViewProps {
  refreshKey: number;
  onOpenFile: (path: string, line?: number) => void;
}

const WEEKDAYS = ['Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'Sb', 'Nd'];
const MONTHS = [
  'Styczeń',
  'Luty',
  'Marzec',
  'Kwiecień',
  'Maj',
  'Czerwiec',
  'Lipiec',
  'Sierpień',
  'Wrzesień',
  'Październik',
  'Listopad',
  'Grudzień',
];

function pad2(n: number) {
  return String(n).padStart(2, '0');
}

export const CalendarView: React.FC<CalendarViewProps> = ({ refreshKey, onOpenFile }) => {
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;

  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1); // 1..12
  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [calData, setCalData] = useState<CalendarPayload | null>(null);
  const [newTaskText, setNewTaskText] = useState('');
  const [showDone, setShowDone] = useState(false);

  const load = useCallback(() => {
    api.getCalendar(year, month).then(setCalData).catch(() => {});
  }, [year, month]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const shiftMonth = (delta: number) => {
    let m = month + delta;
    let y = year;
    if (m < 1) {
      m = 12;
      y--;
    } else if (m > 12) {
      m = 1;
      y++;
    }
    setYear(y);
    setMonth(m);
  };

  // Build Monday-first grid cells
  const firstDay = new Date(year, month - 1, 1);
  const startDow = (firstDay.getDay() + 6) % 7; // Mon=0 .. Sun=6
  const daysInMonth = new Date(year, month, 0).getDate();

  const cells: (string | null)[] = [];
  for (let i = 0; i < startDow; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push(`${year}-${pad2(month)}-${pad2(d)}`);
  }

  const selDaily = calData?.dailyNotes[selectedDate];
  const selMarket = calData?.marketNotes[selectedDate];
  const allSelTasks = calData?.tasksByDate[selectedDate] || [];
  const selTasks = showDone ? allSelTasks : allSelTasks.filter((t) => !t.done);
  const hiddenDoneCount = allSelTasks.filter((t) => t.done).length;

  const handleOpenOrCreateDaily = async () => {
    if (selDaily) {
      onOpenFile(selDaily);
      return;
    }
    const res = await api.openDailyNoteForDate(selectedDate);
    load();
    onOpenFile(res.path);
  };

  const handleAddTaskForDay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskText.trim()) return;
    await api.addTask({
      path: 'Notatki dzienne/Lista Zadań.md',
      text: newTaskText.trim(),
      due: selectedDate,
    });
    setNewTaskText('');
    load();
  };

  return (
    <div className="calendar-page">
      <div className="calendar-layout">
        {/* Month Grid */}
        <section className="calendar-grid-panel">
          <div className="calendar-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button className="btn" onClick={() => shiftMonth(-1)} title="Poprzedni miesiąc">
                <ChevronLeft size={16} />
              </button>
              <h2 style={{ margin: 0, fontSize: 18, minWidth: 165, textAlign: 'center' }}>
                {MONTHS[month - 1]} {year}
              </h2>
              <button className="btn" onClick={() => shiftMonth(1)} title="Następny miesiąc">
                <ChevronRight size={16} />
              </button>
            </div>
            <button
              className="btn btn-accent"
              onClick={() => {
                setYear(now.getFullYear());
                setMonth(now.getMonth() + 1);
                setSelectedDate(todayStr);
              }}
            >
              Dzisiaj
            </button>
          </div>

          <div className="calendar-legend">
            <span><i className="cal-dot dot-daily" /> Przegląd dnia</span>
            <span><i className="cal-dot dot-market" /> Przegląd rynku</span>
            <span><i className="cal-dot dot-task" /> Zadania</span>
          </div>

          <div className="calendar-weekdays">
            {WEEKDAYS.map((w) => (
              <div key={w} className="calendar-weekday">{w}</div>
            ))}
          </div>

          <div className="calendar-days">
            {cells.map((dateStr, idx) => {
              if (!dateStr) return <div key={`empty-${idx}`} className="calendar-cell empty" />;
              const dayNum = Number(dateStr.slice(-2));
              const hasDaily = Boolean(calData?.dailyNotes[dateStr]);
              const hasMarket = Boolean(calData?.marketNotes[dateStr]);
              const dayTasksAll = calData?.tasksByDate[dateStr] || [];
              const dayTasks = showDone ? dayTasksAll : dayTasksAll.filter((t) => !t.done);
              const isToday = dateStr === todayStr;
              const isSelected = dateStr === selectedDate;

              return (
                <button
                  key={dateStr}
                  className={`calendar-cell ${isToday ? 'is-today' : ''} ${
                    isSelected ? 'is-selected' : ''
                  }`}
                  onClick={() => setSelectedDate(dateStr)}
                >
                  <span className="calendar-day-num">{dayNum}</span>
                  <div className="calendar-dots">
                    {hasDaily && <span className="cal-dot dot-daily" title="Przegląd dnia" />}
                    {hasMarket && <span className="cal-dot dot-market" title="Przegląd rynku" />}
                    {dayTasks.length > 0 && (
                      <span className="cal-dot dot-task" title={`${dayTasks.length} zadań`} />
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Selected Day Detail Sheet (Super convenient on tablet & phone!) */}
        <aside className="calendar-detail-panel">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
            <CalendarIcon size={18} color="var(--text-accent)" />
            <h3 style={{ margin: 0, fontSize: 16 }}>{selectedDate}</h3>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 18 }}>
            <button
              className="dash-card"
              style={{ padding: '12px 14px' }}
              onClick={handleOpenOrCreateDaily}
            >
              <div className="dash-card-icon" style={{ color: '#a882ff' }}>
                <Sun size={19} />
              </div>
              <div className="dash-card-body">
                <div className="dash-card-title">
                  {selDaily ? 'Otwórz Przegląd dnia' : 'Utwórz Przegląd dnia'}
                </div>
                <div className="dash-card-sub">Przegląd dnia {selectedDate}</div>
              </div>
            </button>

            {selMarket && (
              <button
                className="dash-card"
                style={{ padding: '12px 14px' }}
                onClick={() => onOpenFile(selMarket)}
              >
                <div className="dash-card-icon" style={{ color: '#34d399' }}>
                  <TrendingUp size={19} />
                </div>
                <div className="dash-card-body">
                  <div className="dash-card-title">Otwórz Przegląd rynku</div>
                  <div className="dash-card-sub">Przegląd rynku {selectedDate}</div>
                </div>
              </button>
            )}
          </div>

          <div
            style={{
              marginBottom: 10,
              fontWeight: 600,
              fontSize: 13.5,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 6,
            }}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <CheckCircle2 size={15} /> Zadania na ten dzień ({selTasks.length})
            </span>
            <button
              className={`kanban-chip ${showDone ? 'active' : ''}`}
              onClick={() => setShowDone((v) => !v)}
              title="Przełącz widoczność zrobionych zadań"
            >
              {showDone ? <Eye size={12} /> : <EyeOff size={12} />}
              {showDone ? 'Ukryj zrobione' : `Zrobione${hiddenDoneCount > 0 ? ` (${hiddenDoneCount})` : ''}`}
            </button>
          </div>

          <form onSubmit={handleAddTaskForDay} style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
            <input
              className="property-input"
              style={{ flex: 1, padding: '8px 10px' }}
              placeholder={`+ Zadanie na ${selectedDate}...`}
              value={newTaskText}
              onChange={(e) => setNewTaskText(e.target.value)}
            />
            <button className="btn btn-accent" type="submit">
              <Plus size={14} />
            </button>
          </form>

          {selTasks.length === 0 ? (
            <div style={{ color: 'var(--text-faint)', fontSize: 13 }}>
              Brak zadań z terminem na {selectedDate}.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {selTasks.map((t) => (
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
                    className={`dash-task-text ${t.done ? 'task-done-text' : ''}`}
                    onClick={() => onOpenFile(t.path, t.line)}
                  >
                    {t.text}
                  </span>
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
