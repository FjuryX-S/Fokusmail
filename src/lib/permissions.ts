/**
 * Plattformübergreifende Abfrage und Öffnung von Benachrichtigungs- und Akku-Optimierungsrechten.
 */
import {Capacitor} from '@capacitor/core';
import {
  getNativeSystemPermissionsStatus,
  openNativeBatterySettings,
  openNativeNotificationSettings,
} from './imapClient';
import {
  BrowserNotificationState,
  getNotificationPermissionAsync,
  requestNotificationPermission,
} from './notifications';

const DISMISS_KEY = 'fokusmail_perm_prompt_dismissed_v2';

export interface SystemPermissionsStatus {
  isNativeAndroid: boolean;
  notifications: BrowserNotificationState;
  ignoringBatteryOptimizations: boolean | null;
  apiLevel: number | null;
}

export async function checkSystemPermissions(): Promise<SystemPermissionsStatus> {
  const isNative = Capacitor.isNativePlatform();
  if (isNative) {
    const nativeStatus = await getNativeSystemPermissionsStatus();
    if (nativeStatus) {
      return {
        isNativeAndroid: true,
        notifications: nativeStatus.notifications,
        ignoringBatteryOptimizations: nativeStatus.ignoringBatteryOptimizations,
        apiLevel: nativeStatus.apiLevel,
      };
    }
    const fallbackNotif = await getNotificationPermissionAsync();
    return {
      isNativeAndroid: true,
      notifications: fallbackNotif,
      ignoringBatteryOptimizations: null,
      apiLevel: null,
    };
  }

  const webNotif = await getNotificationPermissionAsync();
  return {
    isNativeAndroid: false,
    notifications: webNotif,
    ignoringBatteryOptimizations: null,
    apiLevel: null,
  };
}

export async function requestAppNotificationPermission(): Promise<SystemPermissionsStatus> {
  await requestNotificationPermission();
  return checkSystemPermissions();
}

export async function openSystemNotificationSettings(): Promise<void> {
  await openNativeNotificationSettings();
}

export async function openSystemBatterySettings(): Promise<void> {
  await openNativeBatterySettings();
}

export function hasDismissedPermissionPrompt(): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissPermissionPrompt(): void {
  try {
    localStorage.setItem(DISMISS_KEY, '1');
  } catch {
    /* ignore storage error */
  }
}
