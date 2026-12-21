import {afterEach, describe, expect, it, vi} from 'vitest';
import {createRequire} from 'node:module';
import {
  dispatchDesktopNotification,
  getDesktopBridge,
  isDesktopApp,
  isSafeExternalUrl,
  openExternalSafe,
  setDesktopBadgeCount,
  type FokusMailDesktopBridge,
} from '../desktop';

const require = createRequire(import.meta.url);
const electronSecurity = require('../../../electron/security.cjs') as {
  isAllowedExternalUrl: (raw: unknown) => boolean;
  isLocalServerUrl: (raw: unknown, origin: unknown) => boolean;
  isLocalApiRequest: (raw: unknown, origin: unknown) => boolean;
  isAllowedPermission: (perm: unknown, url: unknown, origin: unknown) => boolean;
  sanitizeDesktopText: (raw: unknown, maxLength?: number) => string;
  isValidSecretPayload: (value: unknown) => boolean;
  MAX_SECRET_LENGTH: number;
};

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

function setMockWindow(bridge?: Partial<FokusMailDesktopBridge>) {
  Object.defineProperty(globalThis, 'window', {
    value: bridge ? {fokusMailDesktop: bridge} : {},
    configurable: true,
    writable: true,
  });
}

afterEach(() => {
  if (originalWindow) {
    Object.defineProperty(globalThis, 'window', originalWindow);
  } else {
    delete (globalThis as {window?: unknown}).window;
  }
});

describe('electron/security.cjs', () => {
  const ORIGIN = 'http://127.0.0.1:43210';

  it('erlaubt nur https, http und mailto als externe URLs', () => {
    expect(electronSecurity.isAllowedExternalUrl('https://fokusmail.de/hilfe')).toBe(true);
    expect(electronSecurity.isAllowedExternalUrl('http://example.com')).toBe(true);
    expect(electronSecurity.isAllowedExternalUrl('mailto:info@example.com')).toBe(true);

    expect(electronSecurity.isAllowedExternalUrl('javascript:alert(1)')).toBe(false);
    expect(electronSecurity.isAllowedExternalUrl('file:///etc/passwd')).toBe(false);
    expect(electronSecurity.isAllowedExternalUrl('data:text/html,<script>1</script>')).toBe(false);
    expect(electronSecurity.isAllowedExternalUrl('https://example.com/\r\nbad')).toBe(false);
    expect(electronSecurity.isAllowedExternalUrl('')).toBe(false);
    expect(electronSecurity.isAllowedExternalUrl('nicht-eine-url')).toBe(false);
    expect(electronSecurity.isAllowedExternalUrl(123)).toBe(false);
  });

  it('prüft strikt die lokale App-Origin', () => {
    expect(electronSecurity.isLocalServerUrl('http://127.0.0.1:43210/index.html', ORIGIN)).toBe(true);
    expect(electronSecurity.isLocalServerUrl('http://127.0.0.1:9999/api/health', ORIGIN)).toBe(false);
    expect(electronSecurity.isLocalServerUrl('http://localhost:43210/', ORIGIN)).toBe(false);
    expect(electronSecurity.isLocalServerUrl('https://evil.example', ORIGIN)).toBe(false);
    expect(electronSecurity.isLocalServerUrl('bad', ORIGIN)).toBe(false);
    expect(electronSecurity.isLocalServerUrl(ORIGIN, '')).toBe(false);
  });

  it('erkennt lokale /api/-Anfragen für den Desktop-Token-Header', () => {
    expect(electronSecurity.isLocalApiRequest(`${ORIGIN}/api/imap/fetch`, ORIGIN)).toBe(true);
    expect(electronSecurity.isLocalApiRequest(`${ORIGIN}/api`, ORIGIN)).toBe(true);
    expect(electronSecurity.isLocalApiRequest(`${ORIGIN}/apiary`, ORIGIN)).toBe(false);
    expect(electronSecurity.isLocalApiRequest(`${ORIGIN}/assets/app.js`, ORIGIN)).toBe(false);
    expect(electronSecurity.isLocalApiRequest('https://evil.example/api/imap/fetch', ORIGIN)).toBe(false);
  });

  it('erlaubt nur Benachrichtigungen und sichere Zwischenablage für die lokale Origin', () => {
    expect(electronSecurity.isAllowedPermission('notifications', `${ORIGIN}/`, ORIGIN)).toBe(true);
    expect(electronSecurity.isAllowedPermission('clipboard-sanitized-write', `${ORIGIN}/`, ORIGIN)).toBe(true);
    expect(electronSecurity.isAllowedPermission('media', `${ORIGIN}/`, ORIGIN)).toBe(false);
    expect(electronSecurity.isAllowedPermission('geolocation', `${ORIGIN}/`, ORIGIN)).toBe(false);
    expect(electronSecurity.isAllowedPermission('notifications', 'https://evil.example/', ORIGIN)).toBe(false);
  });

  it('bereinigt Steuerzeichen und kürzt Texte für Desktop-Benachrichtigungen', () => {
    expect(electronSecurity.sanitizeDesktopText('Hallo\r\nWelt\u0000!', 20)).toBe('Hallo Welt !');
    expect(electronSecurity.sanitizeDesktopText('A'.repeat(20), 10)).toBe('AAAAAAAAA…');
    expect(electronSecurity.sanitizeDesktopText(null)).toBe('');
  });

  it('validiert Schlüsselbund-Payloads streng nach Typ und Größe', () => {
    expect(electronSecurity.isValidSecretPayload('geheim')).toBe(true);
    expect(electronSecurity.isValidSecretPayload('')).toBe(false);
    expect(electronSecurity.isValidSecretPayload(42)).toBe(false);
    expect(electronSecurity.isValidSecretPayload('x'.repeat(electronSecurity.MAX_SECRET_LENGTH + 1))).toBe(false);
  });
});

describe('src/lib/desktop.ts', () => {
  it('erkennt Nicht-Desktop-Umgebung sauber', async () => {
    setMockWindow(undefined);
    expect(isDesktopApp()).toBe(false);
    expect(getDesktopBridge()).toBeNull();
    expect(await dispatchDesktopNotification('Hi', 'Test')).toBe(false);
    expect(await setDesktopBadgeCount(3)).toBe(false);
    expect(await openExternalSafe('https://example.com')).toBe(false);
  });

  it('validiert externe URLs auch im Frontend-Helper', () => {
    expect(isSafeExternalUrl('https://fokusmail.de')).toBe(true);
    expect(isSafeExternalUrl('mailto:test@example.com')).toBe(true);
    expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeExternalUrl('file:///home/user/.ssh/id_rsa')).toBe(false);
    expect(isSafeExternalUrl('https://example.com/\n')).toBe(false);
  });

  it('leitet Benachrichtigungen, Badge-Zähler und sichere Links an die Bridge weiter', async () => {
    const notify = vi.fn().mockResolvedValue(true);
    const setBadgeCount = vi.fn().mockResolvedValue(true);
    const openExternal = vi.fn().mockResolvedValue(true);
    setMockWindow({
      isDesktop: true,
      platform: 'linux',
      notify,
      setBadgeCount,
      openExternal,
      isKeyringAvailable: vi.fn().mockResolvedValue(true),
      encryptSecret: vi.fn().mockResolvedValue('enc'),
      decryptSecret: vi.fn().mockResolvedValue('dec'),
    });

    expect(isDesktopApp()).toBe(true);
    expect(await dispatchDesktopNotification('Neue Mail', 'Hallo')).toBe(true);
    expect(notify).toHaveBeenCalledWith('Neue Mail', 'Hallo');

    expect(await setDesktopBadgeCount(12.7)).toBe(true);
    expect(setBadgeCount).toHaveBeenCalledWith(12);
    expect(await setDesktopBadgeCount(-5)).toBe(true);
    expect(setBadgeCount).toHaveBeenCalledWith(0);
    expect(await setDesktopBadgeCount(99999)).toBe(true);
    expect(setBadgeCount).toHaveBeenCalledWith(9999);

    expect(await openExternalSafe('https://fokusmail.de')).toBe(true);
    expect(openExternal).toHaveBeenCalledWith('https://fokusmail.de');

    expect(await openExternalSafe('javascript:alert(1)')).toBe(false);
    expect(openExternal).toHaveBeenCalledTimes(1);
  });

  it('fängt Fehler aus der Bridge ab und gibt false zurück', async () => {
    setMockWindow({
      isDesktop: true,
      platform: 'linux',
      notify: vi.fn().mockRejectedValue(new Error('boom')),
      setBadgeCount: vi.fn().mockRejectedValue(new Error('boom')),
      openExternal: vi.fn().mockRejectedValue(new Error('boom')),
      isKeyringAvailable: vi.fn().mockResolvedValue(false),
      encryptSecret: vi.fn().mockResolvedValue(null),
      decryptSecret: vi.fn().mockResolvedValue(null),
    });

    expect(await dispatchDesktopNotification('T', 'B')).toBe(false);
    expect(await setDesktopBadgeCount(2)).toBe(false);
    expect(await openExternalSafe('https://example.com')).toBe(false);
  });
});
