import { BrowserWindow, screen, type Rectangle } from 'electron';
import * as path from 'path';
import type Store from 'electron-store';
import { getAppIcon } from './app-icon';

let souWindow: BrowserWindow | null = null;
let pendingProjectId = '';

function clampSavedBounds(value: Rectangle): Rectangle {
  const display = screen.getDisplayMatching(value);
  const area = display.workArea;
  return {
    width: 420,
    height: 560,
    x: Math.max(area.x, Math.min(value.x, area.x + area.width - 420)),
    y: Math.max(area.y, Math.min(value.y, area.y + area.height - 560))
  };
}

function savedBounds(store: Store): Rectangle | undefined {
  const value = store.get('souBounds') as Partial<Rectangle> | undefined;
  if (!value || typeof value.width !== 'number' || typeof value.height !== 'number' || typeof value.x !== 'number' || typeof value.y !== 'number') return undefined;
  return clampSavedBounds({ x: value.x, y: value.y, width: 420, height: 560 });
}

function centeredBounds(): Rectangle {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  return { x: Math.round(display.x + (display.width - 420) / 2), y: Math.round(display.y + (display.height - 560) / 2), width: 420, height: 560 };
}

export function getSouWindow(): BrowserWindow | null {
  return souWindow && !souWindow.isDestroyed() ? souWindow : null;
}

export function openSouWindow(store: Store, projectId: string): void {
  pendingProjectId = projectId;
  if (souWindow && !souWindow.isDestroyed()) {
    souWindow.webContents.send('sou:project', projectId);
    souWindow.show();
    souWindow.focus();
    return;
  }

  const bounds = savedBounds(store) ?? centeredBounds();
  souWindow = new BrowserWindow({
    ...bounds,
    useContentSize: true,
    minWidth: 420,
    maxWidth: 420,
    minHeight: 560,
    maxHeight: 560,
    resizable: false,
    frame: false,
    backgroundColor: '#f8f8f6',
    alwaysOnTop: false,
    icon: getAppIcon() ?? undefined,
    webPreferences: {
      preload: path.join(__dirname, 'sou-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  souWindow.on('move', () => {
    if (!souWindow || souWindow.isDestroyed()) return;
    store.set('souBounds', souWindow.getBounds());
  });
  souWindow.on('closed', () => {
    souWindow = null;
  });
  souWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  souWindow.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith('http://localhost:5175/') || url.startsWith('file://')) return;
    event.preventDefault();
  });

  if (!process.env.HENG_SCH_BUILT || process.env.HENG_SCH_BUILT !== '1') {
    void souWindow.loadURL(`http://localhost:5175/sou.html?projectId=${encodeURIComponent(projectId)}`);
  } else {
    void souWindow.loadFile(path.join(__dirname, '../sou.html'), { query: { projectId } });
  }
  souWindow.show();
}

export function closeSouWindow(): void {
  if (souWindow && !souWindow.isDestroyed()) souWindow.close();
}

export function getPendingSouProjectId(): string {
  return pendingProjectId;
}
