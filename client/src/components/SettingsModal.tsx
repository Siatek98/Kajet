import React, { useEffect, useState } from 'react';
import { Palette, Wifi, Keyboard, Info, X, Copy, Check } from 'lucide-react';
import { api } from '../api/client';
import { THEMES, type ThemeDefinition } from '../themes';
import type { VaultConfig } from '../../../shared/types';

interface SettingsModalProps {
  config: VaultConfig;
  initialTab?: string;
  onClose: () => void;
  onUpdateAppearance: (patch: Partial<VaultConfig['appearance']>) => void;
}

const ACCENT_PRESETS = [
  '#7f6df2',
  '#cba6f7',
  '#7aa2f7',
  '#88c0d0',
  '#34d399',
  '#d79921',
  '#ebbcba',
  '#ec4899',
  '#ef4444',
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  config,
  initialTab = 'appearance',
  onClose,
  onUpdateAppearance,
}) => {
  const [tab, setTab] = useState(initialTab);
  const [qr, setQr] = useState<{ url: string; qrDataUrl: string } | null>(null);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  useEffect(() => {
    if (tab === 'network') {
      api.getNetworkQr().then(setQr).catch(() => {});
    }
  }, [tab]);

  const toggleSnippet = (name: string) => {
    const set = new Set(config.appearance.enabledCssSnippets);
    if (set.has(name)) set.delete(name);
    else set.add(name);
    onUpdateAppearance({ enabledCssSnippets: Array.from(set) });
  };

  const applyTheme = (t: ThemeDefinition) => {
    onUpdateAppearance({
      themeId: t.id,
      theme: t.base,
      accentColor: t.defaultAccent,
    });
  };

  const copyText = (txt: string) => {
    navigator.clipboard?.writeText(txt);
    setCopiedUrl(txt);
    setTimeout(() => setCopiedUrl(null), 1500);
  };

  return (
    <div className="modal-backdrop" onClick={onClose} style={{ paddingTop: '5vh' }}>
      <div className="settings-modal" onClick={(e) => e.stopPropagation()}>
        <nav className="settings-nav">
          <div className="settings-nav-section">Kajet</div>
          <button
            className={`settings-nav-btn ${tab === 'appearance' ? 'active' : ''}`}
            onClick={() => setTab('appearance')}
          >
            <Palette size={15} /> Motywy i Wygląd
          </button>
          <button
            className={`settings-nav-btn ${tab === 'network' ? 'active' : ''}`}
            onClick={() => setTab('network')}
          >
            <Wifi size={15} /> WireGuard i Sieć
          </button>
          <button
            className={`settings-nav-btn ${tab === 'hotkeys' ? 'active' : ''}`}
            onClick={() => setTab('hotkeys')}
          >
            <Keyboard size={15} /> Skróty klawiszowe
          </button>
          <button
            className={`settings-nav-btn ${tab === 'about' ? 'active' : ''}`}
            onClick={() => setTab('about')}
          >
            <Info size={15} /> Sejf i Statystyki
          </button>
        </nav>

        <div className="settings-body">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: 14,
            }}
          >
            <h2 style={{ margin: 0, fontSize: 19 }}>
              {tab === 'appearance' && 'Motywy i Wygląd'}
              {tab === 'network' && 'Dostęp przez WireGuard (Android, Windows, PWA)'}
              {tab === 'hotkeys' && 'Skróty klawiszowe'}
              {tab === 'about' && 'Kajet — Informacje o sejfie'}
            </h2>
            <button className="icon-btn" onClick={onClose}>
              <X size={18} />
            </button>
          </div>

          {tab === 'appearance' && (
            <>
              <div style={{ marginBottom: 18 }}>
                <div style={{ fontSize: 13.5, fontWeight: 600, marginBottom: 8 }}>
                  Wybierz motyw ({THEMES.length} motywów)
                </div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
                    gap: 10,
                  }}
                >
                  {THEMES.map((t) => {
                    const isSelected = config.appearance.themeId === t.id;
                    return (
                      <button
                        key={t.id}
                        onClick={() => applyTheme(t)}
                        style={{
                          textAlign: 'left',
                          padding: '10px 12px',
                          borderRadius: 8,
                          cursor: 'pointer',
                          background: t.swatches[0],
                          color: t.swatches[3],
                          border: isSelected
                            ? `2px solid ${t.swatches[2]}`
                            : '1px solid var(--background-modifier-border)',
                          boxShadow: isSelected
                            ? `0 0 0 2px color-mix(in srgb, ${t.swatches[2]} 30%, transparent)`
                            : 'none',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 6,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <strong style={{ fontSize: 13 }}>{t.name}</strong>
                          <div style={{ display: 'flex', gap: 4 }}>
                            {t.swatches.map((hex, i) => (
                              <span
                                key={i}
                                style={{
                                  width: 11,
                                  height: 11,
                                  borderRadius: '50%',
                                  background: hex,
                                  border: '1px solid rgba(128,128,128,0.4)',
                                }}
                              />
                            ))}
                          </div>
                        </div>
                        <span style={{ fontSize: 11.5, opacity: 0.78, lineHeight: 1.3 }}>
                          {t.description}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="setting-item">
                <div className="setting-item-info">
                  <h4>Kolor akcentu</h4>
                  <p>Nadpisz kolor linków, aktywnych elementów i przycisków.</p>
                </div>
                <div style={{ display: 'flex', gap: 7, alignItems: 'center', flexWrap: 'wrap' }}>
                  {ACCENT_PRESETS.map((c) => (
                    <button
                      key={c}
                      onClick={() => onUpdateAppearance({ accentColor: c })}
                      style={{
                        width: 22,
                        height: 22,
                        borderRadius: '50%',
                        background: c,
                        border:
                          config.appearance.accentColor === c
                            ? '2px solid var(--text-normal)'
                            : '2px solid transparent',
                        cursor: 'pointer',
                      }}
                    />
                  ))}
                </div>
              </div>

              <div className="setting-item">
                <div className="setting-item-info">
                  <h4>Rozmiar czcionki ({config.appearance.baseFontSize}px)</h4>
                  <p>Bazowy rozmiar tekstu w edytorze i podglądzie notatek.</p>
                </div>
                <input
                  type="range"
                  min={11}
                  max={28}
                  value={config.appearance.baseFontSize}
                  onChange={(e) => onUpdateAppearance({ baseFontSize: Number(e.target.value) })}
                />
              </div>

              <div className="setting-item">
                <div className="setting-item-info">
                  <h4>Czytelna szerokość linii (Readable line length)</h4>
                  <p>Ogranicza szerokość kolumny tekstu do 760px dla wygodniejszego czytania.</p>
                </div>
                <input
                  type="checkbox"
                  className="task-checkbox"
                  checked={config.appearance.readableLineLength}
                  onChange={(e) => onUpdateAppearance({ readableLineLength: e.target.checked })}
                />
              </div>

              <div className="setting-item">
                <div className="setting-item-info">
                  <h4>Pokaż wszystkie pliki i foldery</h4>
                  <p>
                    Domyślnie ukrywa pliki ukryte (z kropką) i nieobsługiwane formaty (np. kopie <code>.bak</code>, <code>.conflict</code>, <code>.json</code>), pokazując tylko notatki, PDF, obrazy, Canvas i HTML.
                  </p>
                </div>
                <input
                  type="checkbox"
                  className="task-checkbox"
                  checked={Boolean(config.appearance.showAllFiles)}
                  onChange={(e) => onUpdateAppearance({ showAllFiles: e.target.checked })}
                />
              </div>

              <div className="setting-item" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                <div className="setting-item-info">
                  <h4>Snippety CSS (.obsidian/snippets)</h4>
                  <p>Wczytywane bezpośrednio z folderu Twojego sejfu (np. cockpit.css).</p>
                </div>
                {config.availableSnippets.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: 'var(--text-faint)' }}>
                    Brak plików .css w .obsidian/snippets
                  </div>
                ) : (
                  config.availableSnippets.map((sn) => (
                    <label
                      key={sn}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '6px 0',
                      }}
                    >
                      <span>{sn}.css</span>
                      <input
                        type="checkbox"
                        className="task-checkbox"
                        checked={config.appearance.enabledCssSnippets.includes(sn)}
                        onChange={() => toggleSnippet(sn)}
                      />
                    </label>
                  ))
                )}
              </div>
            </>
          )}

          {tab === 'network' && (
            <>
              <div
                className="setting-item"
                style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}
              >
                <div className="setting-item-info">
                  <h4>Aktywne adresy serwera Kajet</h4>
                  <p>
                    Urządzenia z WireGuard mogą korzystać z aplikacji <strong>Kajet.apk</strong> (Android),{' '}
                    <strong>Kajet.exe</strong> (Windows) lub otworzyć adres w przeglądarce jako PWA.
                  </p>
                </div>
                {config.network.urls.map((url) => (
                  <div
                    key={url}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '8px 12px',
                      borderRadius: 6,
                      background: 'var(--background-secondary)',
                      border: '1px solid var(--background-modifier-border)',
                    }}
                  >
                    <code style={{ fontSize: 13.5 }}>{url}</code>
                    <button className="btn" onClick={() => copyText(url)}>
                      {copiedUrl === url ? <Check size={14} /> : <Copy size={14} />}
                      {copiedUrl === url ? 'Skopiowano' : 'Kopiuj'}
                    </button>
                  </div>
                ))}
              </div>

              {qr && (
                <div className="setting-item">
                  <div className="setting-item-info">
                    <h4>Kod QR na telefon (WireGuard)</h4>
                    <p>Zeskanuj telefonem z włączonym WireGuardem, aby od razu otworzyć Kajet.</p>
                    <p style={{ marginTop: 6 }}>
                      Aktywne połączenia WebSocket: <strong>{config.network.connectedClients}</strong>
                    </p>
                  </div>
                  <img
                    src={qr.qrDataUrl}
                    alt="QR WireGuard"
                    style={{
                      width: 170,
                      height: 170,
                      borderRadius: 8,
                      border: '1px solid var(--background-modifier-border)',
                    }}
                  />
                </div>
              )}
            </>
          )}

          {tab === 'hotkeys' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {[
                ['Szybkie przełączanie (Quick Switcher)', 'Ctrl + O'],
                ['Paleta poleceń (Command Palette)', 'Ctrl + P'],
                ['Globalne wyszukiwanie', 'Ctrl + Shift + F'],
                ['Przełącz tryb (Live Preview / Podgląd / Źródło)', 'Ctrl + E'],
                ['Widok grafu wiedzy', 'Ctrl + G'],
                ['Przełącz lewy panel boczny', 'Ctrl + \\'],
                ['Pogrubienie / Kursywa / Link (w edytorze)', 'Ctrl + B / I / K'],
                ['Przełącz checkbox zadania (w edytorze)', 'Ctrl + L'],
                ['Nowa notatka', 'Ctrl + N'],
                ['Zapisz natychmiast', 'Ctrl + S'],
                ['Historia Wstecz / Dalej', 'Alt + ← / Alt + →'],
                ['Ustawienia i Motywy', 'Ctrl + ,'],
              ].map(([desc, key]) => (
                <div className="setting-item" key={desc} style={{ padding: '9px 0' }}>
                  <span>{desc}</span>
                  <kbd
                    style={{
                      padding: '3px 8px',
                      borderRadius: 4,
                      background: 'var(--background-secondary)',
                      border: '1px solid var(--background-modifier-border)',
                      fontSize: 12,
                    }}
                  >
                    {key}
                  </kbd>
                </div>
              ))}
            </div>
          )}

          {tab === 'about' && (
            <>
              <div className="setting-item">
                <div className="setting-item-info">
                  <h4>Ścieżka sejfu</h4>
                  <p>
                    <code>{config.vaultPath}</code>
                  </p>
                </div>
              </div>
              <div className="setting-item">
                <div className="setting-item-info">
                  <h4>Strona główna & Notatki dzienne</h4>
                  <p>
                    Strona główna: <code>{config.homepage}</code> · Dzienne:{' '}
                    <code>
                      {config.dailyNotes.folder}/{config.dailyNotes.format}.md
                    </code>
                  </p>
                </div>
              </div>
              <div className="setting-item">
                <div className="setting-item-info">
                  <h4>Statystyki sejfu</h4>
                  <p>
                    Plików ogółem: <strong>{config.stats.totalFiles}</strong> · Notatek Markdown:{' '}
                    <strong>{config.stats.markdownFiles}</strong> · Słów:{' '}
                    <strong>{config.stats.totalWords.toLocaleString('pl-PL')}</strong> · Tagów:{' '}
                    <strong>{config.stats.totalTags}</strong> · Zadań otwartych:{' '}
                    <strong>{config.stats.openTasks}</strong> / {config.stats.totalTasks}
                  </p>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
