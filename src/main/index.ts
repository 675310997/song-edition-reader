import { setDefaultResultOrder } from 'node:dns';
import { app, BrowserWindow, shell } from 'electron';
import path from 'node:path';
import { registerIpcHandlers } from './ipcHandlers';
import { isAllowedExternalUrl, prewarmConnections } from './net/httpClient';

try { setDefaultResultOrder('ipv4first'); } catch { /* 旧版运行环境使用系统默认顺序 */ }

function openLink(url: string) {
  if (isAllowedExternalUrl(url)) void shell.openExternal(url).catch(console.error);
}
function createWindow() {
  const win = new BrowserWindow({
    frame: false, titleBarStyle: 'hidden', width: 1360, height: 880, minWidth: 960, minHeight: 640,
    backgroundColor: '#FAF8F3',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  });
  win.webContents.on('will-navigate', (event, url) => {
    event.preventDefault();
    openLink(url);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    openLink(url);
    return { action: 'deny' };
  });
  const dev = process.env.ELECTRON_RENDERER_URL;
  if (dev) void win.loadURL(dev);
  else void win.loadFile(path.join(__dirname, '../dist/index.html'));
  if (process.env.FOLIO_DISABLE_PREWARM !== '1') {
    prewarmConnections();
    for (const url of ['https://new.shuge.org/', 'https://openstax.org/']) {
      void fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(3500) }).catch(() => {});
    }
  }
}
app.whenReady().then(() => {
  registerIpcHandlers();
  createWindow();
  app.on('activate', () => {
    if (!BrowserWindow.getAllWindows().length) createWindow();
  });
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
