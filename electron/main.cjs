'use strict';

/**
 * Electron-Hauptprozess für die FokusMail-Linux-Desktop-App.
 *
 * Startet das gebündelte Loopback-Backend (`dist-electron/server.mjs`) ausschließlich auf
 * `127.0.0.1` (zufälliger Port) mit einem pro Start erzeugten 256-Bit-Sitzungs-Token,
 * härtet die Chromium-Session (Sandbox, `contextIsolation`, Origin-Sperre) und stellt
 * abgesicherte IPC-Handler für OS-Benachrichtigungen, Badge/Tray, externe Links sowie
 * die System-Schlüsselbund-Verschlüsselung (`safeStorage` / `libsecret`) bereit.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {
  app,
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  ipcMain,
  nativeImage,
  safeStorage,
  session,
  shell,
} = require('electron');
const {
  isAllowedExternalUrl,
  isAllowedPermission,
  isLocalApiRequest,
  isLocalServerUrl,
  isValidSecretPayload,
  sanitizeDesktopText,
} = require('./security.cjs');

const APP_NAME = 'FokusMail';
const DESKTOP_TOKEN_HEADER = 'X-FokusMail-Desktop-Token';

let mainWindow = null;
let tray = null;
let serverHandle = null;
let serverOrigin = '';
let isQuitting = false;
const desktopToken = crypto.randomBytes(32).toString('hex');

app.setName(APP_NAME);
if (process.platform === 'linux') {
  app.setDesktopName('fokusmail.desktop');
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    focusMainWindow();
  });
}

function getAppIconPath() {
  const candidates = [
    path.join(app.getAppPath(), 'public', 'pwa-512x512.png'),
    path.join(app.getAppPath(), 'dist', 'pwa-512x512.png'),
    path.join(app.getAppPath(), 'public', 'pwa-192x192.png'),
    path.join(app.getAppPath(), 'dist', 'pwa-192x192.png'),
  ];
  return candidates.find((p) => fs.existsSync(p)) || '';
}

function focusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function resolveDistDir() {
  const appDist = path.join(app.getAppPath(), 'dist');
  if (fs.existsSync(path.join(appDist, 'index.html'))) return appDist;
  const localDist = path.resolve(__dirname, '..', 'dist');
  return localDist;
}

async function startLocalBackend() {
  const serverBundle = path.join(app.getAppPath(), 'dist-electron', 'server.mjs');
  const fallbackBundle = path.resolve(__dirname, '..', 'dist-electron', 'server.mjs');
  const entry = fs.existsSync(serverBundle) ? serverBundle : fallbackBundle;

  const mod = await import(pathToFileURL(entry).href);
  if (typeof mod.startServer !== 'function') {
    throw new Error('Bundled backend does not export startServer().');
  }

  serverHandle = await mod.startServer({
    host: '127.0.0.1',
    port: 0,
    distDir: resolveDistDir(),
    desktopToken,
  });
  serverOrigin = `http://127.0.0.1:${serverHandle.port}`;
}

function configureSessionSecurity() {
  const defaultSession = session.defaultSession;

  // Attach ephemeral in-memory token strictly to our own loopback /api/* requests.
  defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const requestHeaders = {...details.requestHeaders};
    if (serverOrigin && isLocalApiRequest(details.url, serverOrigin)) {
      requestHeaders[DESKTOP_TOKEN_HEADER] = desktopToken;
    }
    callback({requestHeaders});
  });

  // Allow only notifications & sanitized clipboard writes from the local app origin.
  defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const reqUrl = details?.requestingUrl || webContents?.getURL() || '';
    callback(isAllowedPermission(permission, reqUrl, serverOrigin));
  });

  defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    const originUrl = requestingOrigin || webContents?.getURL() || '';
    return isAllowedPermission(permission, originUrl, serverOrigin);
  });

  // Disable Chromium spellchecker so no .bdic dictionaries are downloaded from Google (redirector.gvt1.com).
  try {
    if (typeof defaultSession.setSpellCheckerEnabled === 'function') {
      defaultSession.setSpellCheckerEnabled(false);
    }
  } catch {
    // Ignore when unavailable in older Electron builds
  }
}

function registerIpcHandlers() {
  ipcMain.handle('fokusmail:notify', (event, payload) => {
    if (!isLocalServerUrl(event.senderFrame?.url || '', serverOrigin)) return false;
    if (!Notification.isSupported()) return false;
    const title = sanitizeDesktopText(payload?.title, 120) || APP_NAME;
    const body = sanitizeDesktopText(payload?.body, 280);
    const iconPath = getAppIconPath();
    try {
      const note = new Notification({
        title,
        body,
        ...(iconPath ? {icon: iconPath} : {}),
      });
      note.on('click', () => focusMainWindow());
      note.show();
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('fokusmail:set-badge', (event, count) => {
    if (!isLocalServerUrl(event.senderFrame?.url || '', serverOrigin)) return false;
    const safeCount = Number.isFinite(count) ? Math.max(0, Math.min(9999, Math.floor(count))) : 0;
    try {
      if (typeof app.setBadgeCount === 'function') {
        app.setBadgeCount(safeCount);
      }
      if (tray && !tray.isDestroyed()) {
        tray.setToolTip(safeCount > 0 ? `${APP_NAME} · ${safeCount} ungelesen` : APP_NAME);
      }
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('fokusmail:open-external', async (event, rawUrl) => {
    if (!isLocalServerUrl(event.senderFrame?.url || '', serverOrigin)) return false;
    if (!isAllowedExternalUrl(rawUrl)) return false;
    try {
      await shell.openExternal(rawUrl.trim());
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('fokusmail:keyring-available', (event) => {
    if (!isLocalServerUrl(event.senderFrame?.url || '', serverOrigin)) return false;
    try {
      return safeStorage.isEncryptionAvailable();
    } catch {
      return false;
    }
  });

  ipcMain.handle('fokusmail:encrypt-secret', (event, plainText) => {
    if (!isLocalServerUrl(event.senderFrame?.url || '', serverOrigin)) return null;
    if (!isValidSecretPayload(plainText)) return null;
    try {
      if (!safeStorage.isEncryptionAvailable()) return null;
      return safeStorage.encryptString(plainText).toString('base64');
    } catch {
      return null;
    }
  });

  ipcMain.handle('fokusmail:decrypt-secret', (event, base64Cipher) => {
    if (!isLocalServerUrl(event.senderFrame?.url || '', serverOrigin)) return null;
    if (!isValidSecretPayload(base64Cipher)) return null;
    try {
      if (!safeStorage.isEncryptionAvailable()) return null;
      const buf = Buffer.from(base64Cipher, 'base64');
      return safeStorage.decryptString(buf);
    } catch {
      return null;
    }
  });
}

function createApplicationMenu() {
  const template = [
    {
      label: 'Datei',
      submenu: [
        {
          label: 'Fenster anzeigen',
          click: () => focusMainWindow(),
        },
        {type: 'separator'},
        {
          label: 'Beenden',
          accelerator: 'CmdOrCtrl+Q',
          click: () => {
            isQuitting = true;
            app.quit();
          },
        },
      ],
    },
    {
      label: 'Bearbeiten',
      submenu: [
        {label: 'Rückgängig', role: 'undo'},
        {label: 'Wiederholen', role: 'redo'},
        {type: 'separator'},
        {label: 'Ausschneiden', role: 'cut'},
        {label: 'Kopieren', role: 'copy'},
        {label: 'Einfügen', role: 'paste'},
        {label: 'Alles auswählen', role: 'selectAll'},
      ],
    },
    {
      label: 'Ansicht',
      submenu: [
        {label: 'Neu laden', role: 'reload'},
        {type: 'separator'},
        {label: 'Vergrößern', role: 'zoomIn'},
        {label: 'Verkleinern', role: 'zoomOut'},
        {label: 'Standardgröße', role: 'resetZoom'},
        {type: 'separator'},
        {label: 'Vollbild', role: 'togglefullscreen'},
      ],
    },
    {
      label: 'Hilfe',
      submenu: [
        {
          label: 'Über FokusMail',
          click: () => focusMainWindow(),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createTray() {
  const iconPath = getAppIconPath();
  if (!iconPath) return;
  try {
    const icon = nativeImage.createFromPath(iconPath).resize({width: 24, height: 24});
    tray = new Tray(icon);
    tray.setToolTip(APP_NAME);
    tray.setContextMenu(
      Menu.buildFromTemplate([
        {label: 'FokusMail öffnen', click: () => focusMainWindow()},
        {type: 'separator'},
        {
          label: 'Beenden',
          click: () => {
            isQuitting = true;
            app.quit();
          },
        },
      ])
    );
    tray.on('click', () => focusMainWindow());
  } catch {
    tray = null;
  }
}

function createMainWindow() {
  const iconPath = getAppIconPath();
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 920,
    minHeight: 600,
    title: APP_NAME,
    backgroundColor: '#F4F7FA',
    show: false,
    ...(iconPath ? {icon: iconPath} : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
    },
  });

  // Never allow navigation away from our local loopback origin inside the app window.
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isLocalServerUrl(targetUrl, serverOrigin)) {
      event.preventDefault();
      if (isAllowedExternalUrl(targetUrl)) {
        void shell.openExternal(targetUrl);
      }
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({url}) => {
    if (isAllowedExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return {action: 'deny'};
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  // Keep running in the tray when closing the window if a tray icon is active.
  mainWindow.on('close', (event) => {
    if (!isQuitting && tray && !tray.isDestroyed()) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  void mainWindow.loadURL(serverOrigin);
}

app.on('before-quit', () => {
  isQuitting = true;
  if (serverHandle && typeof serverHandle.close === 'function') {
    void serverHandle.close();
    serverHandle = null;
  }
});

app.on('window-all-closed', () => {
  if (!tray || tray.isDestroyed()) {
    app.quit();
  }
});

app.on('activate', () => {
  if (!mainWindow) {
    createMainWindow();
  } else {
    focusMainWindow();
  }
});

if (gotSingleInstanceLock) {
  app
    .whenReady()
    .then(async () => {
      await startLocalBackend();
      configureSessionSecurity();
      registerIpcHandlers();
      createApplicationMenu();
      createTray();
      createMainWindow();
    })
    .catch((err) => {
      console.error('FokusMail Desktop konnte nicht gestartet werden:', err?.message || err);
      isQuitting = true;
      app.quit();
    });
}
