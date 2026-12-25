/**
 * Typsicherer Wrapper um die Electron-Preload-Brücke (`window.fokusMailDesktop`).
 * Bietet sichere Web-Fallbacks für Benachrichtigungen, Badge-Zähler und externe Links.
 */
export interface FokusMailDesktopBridge {
  readonly isDesktop: true;
  readonly platform: string;
  notify(title: string, body: string): Promise<boolean>;
  setBadgeCount(count: number): Promise<boolean>;
  openExternal(url: string): Promise<boolean>;
  isKeyringAvailable(): Promise<boolean>;
  encryptSecret(plainText: string): Promise<string | null>;
  decryptSecret(base64Cipher: string): Promise<string | null>;
}

declare global {
  interface Window {
    fokusMailDesktop?: FokusMailDesktopBridge;
  }
}

const SAFE_EXTERNAL_PROTOCOLS = new Set(['https:', 'http:', 'mailto:']);

export function getDesktopBridge(): FokusMailDesktopBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = window.fokusMailDesktop;
  if (!bridge || bridge.isDesktop !== true) return null;
  return bridge;
}

export function isDesktopApp(): boolean {
  return getDesktopBridge() !== null;
}

export function isSafeExternalUrl(raw: string): boolean {
  if (typeof raw !== 'string') return false;
  if (/[\u0000-\u001f\u007f]/.test(raw)) return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 4096) return false;
  try {
    return SAFE_EXTERNAL_PROTOCOLS.has(new URL(trimmed).protocol);
  } catch {
    return false;
  }
}

export async function dispatchDesktopNotification(
  title: string,
  body: string
): Promise<boolean> {
  const bridge = getDesktopBridge();
  if (!bridge) return false;
  try {
    return await bridge.notify(title, body);
  } catch {
    return false;
  }
}

export async function setDesktopBadgeCount(count: number): Promise<boolean> {
  const bridge = getDesktopBridge();
  if (!bridge) return false;
  const safeCount = Number.isFinite(count) ? Math.max(0, Math.min(9999, Math.floor(count))) : 0;
  try {
    return await bridge.setBadgeCount(safeCount);
  } catch {
    return false;
  }
}

export async function openExternalSafe(url: string): Promise<boolean> {
  if (!isSafeExternalUrl(url)) return false;
  const bridge = getDesktopBridge();
  if (!bridge) return false;
  try {
    return await bridge.openExternal(url.trim());
  } catch {
    return false;
  }
}
