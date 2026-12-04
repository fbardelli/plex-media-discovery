const { app, BrowserWindow, Menu, dialog, safeStorage } = require('electron');
const path = require('path');
const { createServices } = require('./services');
const { registerIpc } = require('./ipc');

let mainWindow = null;
let services = null;

const seedFile = app.isPackaged
  ? path.join(process.resourcesPath, 'seed.db')
  : path.join(__dirname, '..', '..', 'data', 'seed.db');

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://image.tmdb.org https://i.ytimg.com",
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#14161a',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.session.webRequest.onHeadersReceived((details, callback) => {
    callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [CSP] } });
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function buildMenu() {
  const act = (action) => () => mainWindow?.webContents.send('menu:action', action);
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Import CSV…', accelerator: 'CmdOrCtrl+I', click: act('import-csv') },
        { label: 'Export Watchlist…', click: act('export-watchlist') },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: act('settings') },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'Library',
      submenu: [
        { label: 'Scan Plex Library', accelerator: 'CmdOrCtrl+R', click: act('plex-scan') },
        { label: 'Sync Plex Watchlist', click: act('plex-sync') },
        { label: 'Update Catalog from TMDB', click: act('catalog-update') },
      ],
    },
    {
      label: 'View',
      submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'About',
          click: () =>
            dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: 'About',
              message: 'Plex Media Discovery',
              detail:
                `Version ${app.getVersion()}\n\nThis product uses the TMDB API but is not endorsed or certified by TMDB. ` +
                'Streaming availability data is provided by JustWatch via TMDB.',
            }),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(() => {
  try {
    services = createServices({ dataDir: app.getPath('userData'), seedFile, cipher: safeStorage });
  } catch (err) {
    dialog.showErrorBox('Startup error', err.stack || err.message);
    app.quit();
    return;
  }
  registerIpc(services, () => mainWindow);
  buildMenu();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  services?.close();
  services = null;
});
