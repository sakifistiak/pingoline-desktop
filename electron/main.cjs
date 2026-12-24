const { app, BrowserWindow, ipcMain, Menu, session, shell } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { installUpdate } = require('./updater.cjs');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};

const DIST_DIR = path.join(__dirname, '..', 'dist');

function startLocalServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      let filePath = path.join(DIST_DIR, urlPath === '/' ? 'index.html' : urlPath);
      if (!filePath.startsWith(DIST_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(DIST_DIR, 'index.html');
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });

    server.on('error', () => {
      server.listen(0, '127.0.0.1', () => resolve(server.address().port));
    });
    server.listen(45821, '127.0.0.1', () => resolve(45821));
  });
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);

  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    if (permission === 'media' || permission === 'notifications' || permission === 'audioCapture') {
      return callback(true);
    }
    callback(true);
  });

  const port = await startLocalServer();

  const win = new BrowserWindow({
    title: 'PingoLine Dialer',
    width: 380,
    height: 650,
    minWidth: 360,
    minHeight: 600,
    resizable: true,
    icon: path.join(__dirname, '..', 'src-tauri', 'icons', '128x128.png'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });

  let updating = null;
  ipcMain.handle('update:install', () => {
    updating ??= installUpdate((p) => win.webContents.send('update:progress', p)).finally(() => (updating = null));
    return updating;
  });

  // Right click in a text field: Cut / Copy / Paste.
  win.webContents.on('context-menu', (_e, p) => {
    if (!p.isEditable) return;
    Menu.buildFromTemplate([
      { role: 'cut', enabled: p.editFlags.canCut },
      { role: 'copy', enabled: p.editFlags.canCopy },
      { role: 'paste', enabled: p.editFlags.canPaste },
      { type: 'separator' },
      { role: 'selectAll' },
    ]).popup({ window: win });
  });

  // Links (the update download) open in the user's browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  win.loadURL(`http://127.0.0.1:${port}/`);
});

app.on('window-all-closed', () => {
  app.quit();
});
