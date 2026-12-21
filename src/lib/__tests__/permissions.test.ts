import {beforeEach, describe, expect, it, vi} from 'vitest';

const h = vi.hoisted(() => ({
  isNativePlatform: vi.fn(() => false),
  getNativeSystemPermissionsStatus: vi.fn(),
  openNativeBatterySettings: vi.fn(async () => undefined),
  openNativeNotificationSettings: vi.fn(async () => undefined),
  getNotificationPermissionAsync: vi.fn<() => Promise<'granted' | 'denied' | 'default' | 'unsupported'>>(async () => 'default'),
  requestNotificationPermission: vi.fn<() => Promise<'granted' | 'denied' | 'default' | 'unsupported'>>(async () => 'granted'),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {isNativePlatform: h.isNativePlatform},
}));

vi.mock('../imapClient', () => ({
  getNativeSystemPermissionsStatus: h.getNativeSystemPermissionsStatus,
  openNativeBatterySettings: h.openNativeBatterySettings,
  openNativeNotificationSettings: h.openNativeNotificationSettings,
}));

vi.mock('../notifications', () => ({
  getNotificationPermissionAsync: h.getNotificationPermissionAsync,
  requestNotificationPermission: h.requestNotificationPermission,
}));

import {
  checkSystemPermissions,
  dismissPermissionPrompt,
  hasDismissedPermissionPrompt,
  openSystemBatterySettings,
  openSystemNotificationSettings,
  requestAppNotificationPermission,
} from '../permissions';

function installMemoryLocalStorage() {
  const store = new Map<string, string>();
  const ls = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {value: ls, configurable: true});
  return ls;
}

describe('permissions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.isNativePlatform.mockReturnValue(false);
    h.getNotificationPermissionAsync.mockResolvedValue('default');
    h.getNativeSystemPermissionsStatus.mockResolvedValue(null);
    installMemoryLocalStorage();
  });

  it('returns web permission state when not running natively', async () => {
    h.getNotificationPermissionAsync.mockResolvedValueOnce('granted');
    const status = await checkSystemPermissions();
    expect(status).toEqual({
      isNativeAndroid: false,
      notifications: 'granted',
      ignoringBatteryOptimizations: null,
      apiLevel: null,
    });
    expect(h.getNativeSystemPermissionsStatus).not.toHaveBeenCalled();
  });

  it('returns native Android status when plugin responds', async () => {
    h.isNativePlatform.mockReturnValue(true);
    h.getNativeSystemPermissionsStatus.mockResolvedValueOnce({
      notifications: 'granted',
      ignoringBatteryOptimizations: true,
      apiLevel: 35,
    });

    const status = await checkSystemPermissions();
    expect(status).toEqual({
      isNativeAndroid: true,
      notifications: 'granted',
      ignoringBatteryOptimizations: true,
      apiLevel: 35,
    });
    expect(h.getNotificationPermissionAsync).not.toHaveBeenCalled();
  });

  it('falls back to notification plugin check when native status returns null', async () => {
    h.isNativePlatform.mockReturnValue(true);
    h.getNativeSystemPermissionsStatus.mockResolvedValueOnce(null);
    h.getNotificationPermissionAsync.mockResolvedValueOnce('denied');

    const status = await checkSystemPermissions();
    expect(status).toEqual({
      isNativeAndroid: true,
      notifications: 'denied',
      ignoringBatteryOptimizations: null,
      apiLevel: null,
    });
  });

  it('requests notification permission and re-checks system status', async () => {
    h.getNotificationPermissionAsync.mockResolvedValueOnce('granted');
    const status = await requestAppNotificationPermission();
    expect(h.requestNotificationPermission).toHaveBeenCalledTimes(1);
    expect(status.notifications).toBe('granted');
  });

  it('delegates opening notification and battery settings', async () => {
    await openSystemNotificationSettings();
    await openSystemBatterySettings();
    expect(h.openNativeNotificationSettings).toHaveBeenCalledTimes(1);
    expect(h.openNativeBatterySettings).toHaveBeenCalledTimes(1);
  });

  it('persists dismissal flag in localStorage', () => {
    expect(hasDismissedPermissionPrompt()).toBe(false);
    dismissPermissionPrompt();
    expect(hasDismissedPermissionPrompt()).toBe(true);
  });

  it('handles localStorage failures gracefully without throwing', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: () => {
          throw new Error('blocked');
        },
        setItem: () => {
          throw new Error('quota');
        },
      },
      configurable: true,
    });

    expect(() => dismissPermissionPrompt()).not.toThrow();
    expect(hasDismissedPermissionPrompt()).toBe(false);
  });
});
