const { app, BrowserWindow, Menu, shell, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const KAJET_URL = process.env.KAJET_URL || 'http://127.0.0.1:3847';
const STATE_DIR = path.join(os.homedir(), '.local/share/kajet');
const BOUNDS_FILE = path.join(STATE_DIR, 'window-bounds.json');
const ICON_PATH = path.resolve(__dirname, '../assets/kajet.png');

app.setName('Kajet');
app.setPath('userData', path.join(STATE_DIR, 'desktop-data'));

// Single instance lock: clicking Kajet again focuses the existing window
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

let mainWindow = null;
let currentZoomFactor = 1;

function loadBounds() {
  try {
    const raw = JSON.parse(fs.readFileSync(BOUNDS_FILE, 'utf8'));
    if (raw && typeof raw.width === 'number' && typeof raw.height === 'number') {
      return raw;
    }
  } catch {
    // defaults
  }
  return { width: 1380, height: 880, zoomFactor: 1 };
}

function saveBounds(win) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    const bounds = win.getBounds();
    fs.writeFileSync(
      BOUNDS_FILE,
      JSON.stringify({ ...bounds, maximized: win.isMaximized(), zoomFactor: currentZoomFactor }),
      'utf8',
    );
  } catch {
    // ignore
  }
}

ipcMain.on('kajet:set-zoom', (_event, factor) => {
  if (typeof factor === 'number' && factor >= 0.5 && factor <= 2.5) {
    currentZoomFactor = Math.round(factor * 100) / 100;
    if (mainWindow && !mainWindow.isDestroyed()) {
      saveBounds(mainWindow);
    }
  }
});

function createWindow() {
  const saved = loadBounds();
  if (typeof saved.zoomFactor === 'number' && saved.zoomFactor >= 0.5 && saved.zoomFactor <= 2.5) {
    currentZoomFactor = saved.zoomFactor;
  }
  Menu.setApplicationMenu(null);

  mainWindow = new BrowserWindow({
    width: saved.width,
    height: saved.height,
    x: typeof saved.x === 'number' ? saved.x : undefined,
    y: typeof saved.y === 'number' ? saved.y : undefined,
    minWidth: 720,
    minHeight: 500,
    title: 'Kajet',
    icon: ICON_PATH,
    backgroundColor: '#1e1e1e',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      spellcheck: true,
    },
  });

  if (saved.maximized) {
    mainWindow.maximize();
  }

  mainWindow.webContents.on('did-finish-load', () => {
    mainWindow.webContents.setZoomFactor(currentZoomFactor);
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  // External links open in system browser; internal links stay in Kajet
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(KAJET_URL)) {
      return { action: 'allow' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(KAJET_URL)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  // Native context menu for text copy/paste in editor
  mainWindow.webContents.on('context-menu', (_event, params) => {
    const items = [];
    if (params.isEditable) {
      items.push(
        { label: 'Wytnij', role: 'cut', enabled: params.editFlags.canCut },
        { label: 'Kopiuj', role: 'copy', enabled: params.editFlags.canCopy },
        { label: 'Wklej', role: 'paste', enabled: params.editFlags.canPaste },
        { type: 'separator' },
        { label: 'Zaznacz wszystko', role: 'selectAll' },
      );
    } else if (params.selectionText) {
      items.push({ label: 'Kopiuj', role: 'copy' });
    }
    if (items.length > 0) {
      Menu.buildFromTemplate(items).popup({ window: mainWindow });
    }
  });

  // Convenient desktop shortcuts (reload, fullscreen, zoom, devtools)
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') {
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
      event.preventDefault();
    } else if (input.key === 'F5' || ((input.control || input.meta) && input.key.toLowerCase() === 'r')) {
      mainWindow.webContents.reload();
      event.preventDefault();
    } else if (input.key === 'F12' || ((input.control || input.meta) && input.shift && input.key.toLowerCase() === 'i')) {
      mainWindow.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  mainWindow.on('close', () => saveBounds(mainWindow));
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.loadURL(KAJET_URL);
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  app.quit();
});
