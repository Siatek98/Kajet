export interface ThemeDefinition {
  id: string;
  name: string;
  description: string;
  base: 'dark' | 'light';
  defaultAccent: string;
  swatches: [string, string, string, string]; // bg, sidebar, accent, text
}

export const THEMES: ThemeDefinition[] = [
  {
    id: 'obsidian-dark',
    name: 'Obsidian Classic',
    description: 'Oryginalny ciemny grafit i fioletowy akcent',
    base: 'dark',
    defaultAccent: '#7f6df2',
    swatches: ['#1e1e1e', '#262626', '#7f6df2', '#dadada'],
  },
  {
    id: 'obsidian-light',
    name: 'Obsidian Jasny',
    description: 'Czysta biel i kontrastowa typografia na dzień',
    base: 'light',
    defaultAccent: '#6c4ce6',
    swatches: ['#ffffff', '#f6f6f6', '#6c4ce6', '#222222'],
  },
  {
    id: 'catppuccin-mocha',
    name: 'Catppuccin Mocha',
    description: 'Aksamitny ciemny motyw z pastelową lawendą',
    base: 'dark',
    defaultAccent: '#cba6f7',
    swatches: ['#1e1e2e', '#181825', '#cba6f7', '#cdd6f4'],
  },
  {
    id: 'tokyo-night',
    name: 'Tokyo Night',
    description: 'Głęboki nocny granat i błękit (styl Omarchy)',
    base: 'dark',
    defaultAccent: '#7aa2f7',
    swatches: ['#1a1b26', '#16161e', '#7aa2f7', '#c0caf5'],
  },
  {
    id: 'nord',
    name: 'Nord Frost',
    description: 'Spokojny arktyczny błękit i chłodne łupki',
    base: 'dark',
    defaultAccent: '#88c0d0',
    swatches: ['#2e3440', '#272c36', '#88c0d0', '#eceff4'],
  },
  {
    id: 'gruvbox',
    name: 'Gruvbox Warm',
    description: 'Ciepłe retro espresso i bursztynowe złoto',
    base: 'dark',
    defaultAccent: '#d79921',
    swatches: ['#282828', '#1d2021', '#d79921', '#ebdbb2'],
  },
  {
    id: 'rose-pine',
    name: 'Rosé Pine',
    description: 'Elegancki aksamitny fiolet z różanym akcentem',
    base: 'dark',
    defaultAccent: '#ebbcba',
    swatches: ['#191724', '#1f1d2e', '#ebbcba', '#e0def4'],
  },
  {
    id: 'oled-black',
    name: 'OLED Pitch Black',
    description: 'Prawdziwa czerń #000000 — idealna na ekran AMOLED',
    base: 'dark',
    defaultAccent: '#a78bfa',
    swatches: ['#000000', '#0a0a0c', '#a78bfa', '#e6e6e6'],
  },
  {
    id: 'emerald-forest',
    name: 'Emerald Forest',
    description: 'Głęboka leśna zieleń i szmaragdowy kontrast',
    base: 'dark',
    defaultAccent: '#34d399',
    swatches: ['#101916', '#0c1310', '#34d399', '#d8ebe3'],
  },
  {
    id: 'solarized-paper',
    name: 'Solarized Paper',
    description: 'Ciepły jasny pergamin, łagodny dla oczu do czytania',
    base: 'light',
    defaultAccent: '#268bd2',
    swatches: ['#fdf6e3', '#eee8d5', '#268bd2', '#4f5d61'],
  },
];

export function getThemeById(id?: string): ThemeDefinition {
  return THEMES.find((t) => t.id === id) || THEMES[0];
}
