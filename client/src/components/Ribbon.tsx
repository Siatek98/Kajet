import React from 'react';
import {
  PanelLeft,
  Search,
  Network,
  CalendarDays,
  Home,
  Terminal,
  LayoutDashboard,
  Settings,
  Sun,
  Moon,
  FilePlus,
  Wifi,
  Kanban,
  Sparkles,
  HardDrive,
} from 'lucide-react';

interface RibbonProps {
  leftOpen: boolean;
  theme: 'dark' | 'light';
  onToggleLeft: () => void;
  onQuickSwitcher: () => void;
  onOpenSearch: () => void;
  onOpenGraph: () => void;
  onOpenKanban: () => void;
  onOpenCalendar: () => void;
  onOpenAi: () => void;
  onOpenBackups: () => void;
  onOpenHomepage: () => void;
  onNewNote: () => void;
  onNewCanvas: () => void;
  onCommandPalette: () => void;
  onToggleTheme: () => void;
  onOpenSettings: (tab?: string) => void;
}

export const Ribbon: React.FC<RibbonProps> = ({
  leftOpen,
  theme,
  onToggleLeft,
  onQuickSwitcher,
  onOpenSearch,
  onOpenGraph,
  onOpenKanban,
  onOpenCalendar,
  onOpenAi,
  onOpenBackups,
  onOpenHomepage,
  onNewNote,
  onNewCanvas,
  onCommandPalette,
  onToggleTheme,
  onOpenSettings,
}) => {
  return (
    <aside className="ribbon" aria-label="Pasek narzędzi">
      <button
        className={`ribbon-btn ${leftOpen ? 'active' : ''}`}
        onClick={onToggleLeft}
        title="Przełącz lewy panel boczny (Ctrl+\)"
      >
        <PanelLeft size={18} />
      </button>

      <button className="ribbon-btn" onClick={onOpenHomepage} title="Interaktywny Kokpit (Start)">
        <Home size={18} />
      </button>

      <button className="ribbon-btn" onClick={onOpenKanban} title="Tablica Kanban (zadania)">
        <Kanban size={18} />
      </button>

      <button className="ribbon-btn" onClick={onOpenCalendar} title="Kalendarz i notatki dzienne">
        <CalendarDays size={18} />
      </button>

      <button className="ribbon-btn" onClick={onOpenAi} title="Asystent AI (Codex / ChatGPT)">
        <Sparkles size={18} />
      </button>

      <button className="ribbon-btn" onClick={onQuickSwitcher} title="Szybkie przełączanie (Ctrl+O)">
        <FilePlus size={18} />
      </button>

      <button className="ribbon-btn" onClick={onOpenSearch} title="Szukaj w sejfie (Ctrl+Shift+F)">
        <Search size={18} />
      </button>

      <button className="ribbon-btn" onClick={onOpenGraph} title="Otwórz widok grafu (Ctrl+G)">
        <Network size={18} />
      </button>

      <button className="ribbon-btn" onClick={onNewCanvas} title="Nowy Canvas (.canvas)">
        <LayoutDashboard size={18} />
      </button>

      <button className="ribbon-btn" onClick={onCommandPalette} title="Paleta poleceń (Ctrl+P)">
        <Terminal size={18} />
      </button>

      <button className="ribbon-btn" onClick={onNewNote} title="Nowa notatka (Ctrl+N)">
        <span style={{ fontSize: 18, fontWeight: 400, lineHeight: 1 }}>+</span>
      </button>

      <div className="ribbon-spacer" />

      <button
        className="ribbon-btn"
        onClick={onOpenBackups}
        title="Kopie zapasowe ZIP, Tryb Offline i Kosz"
      >
        <HardDrive size={17} />
      </button>

      <button
        className="ribbon-btn"
        onClick={() => onOpenSettings('network')}
        title="Dostęp WireGuard i kod QR"
      >
        <Wifi size={17} />
      </button>

      <button
        className="ribbon-btn"
        onClick={onToggleTheme}
        title={theme === 'dark' ? 'Przełącz na motyw jasny' : 'Przełącz na motyw ciemny'}
      >
        {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
      </button>

      <button className="ribbon-btn" onClick={() => onOpenSettings('appearance')} title="Ustawienia">
        <Settings size={17} />
      </button>
    </aside>
  );
};
