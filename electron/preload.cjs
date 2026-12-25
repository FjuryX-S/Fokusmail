'use strict';

const {contextBridge, ipcRenderer} = require('electron');

/**
 * Minimale, unveränderbare Renderer-Brücke (`window.fokusMailDesktop`).
 * Alle Aufrufe landen in `electron/main.cjs`, wo Origin, Protokolle und Größenlimits geprüft werden.
 */
contextBridge.exposeInMainWorld('fokusMailDesktop', Object.freeze({
  isDesktop: true,
  platform: process.platform,
  notify: (title, body) => ipcRenderer.invoke('fokusmail:notify', {title, body}),
  setBadgeCount: (count) => ipcRenderer.invoke('fokusmail:set-badge', Number(count) || 0),
  openExternal: (url) => ipcRenderer.invoke('fokusmail:open-external', String(url || '')),
  isKeyringAvailable: () => ipcRenderer.invoke('fokusmail:keyring-available'),
  encryptSecret: (plainText) => ipcRenderer.invoke('fokusmail:encrypt-secret', String(plainText || '')),
  decryptSecret: (base64Cipher) => ipcRenderer.invoke('fokusmail:decrypt-secret', String(base64Cipher || '')),
}));
