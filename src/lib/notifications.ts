import {Capacitor} from '@capacitor/core';
import {LocalNotifications} from '@capacitor/local-notifications';
import {AppSettings, MailCategory, SmartCategory} from '../types/mail';

export type BrowserNotificationState = 'granted' | 'denied' | 'default' | 'unsupported';

const ANDROID_CHANNEL_ID = 'fokuspost_mail';
let channelInitialized = false;
let nativeNotificationSeq = 1;

function mapNativePermission(display: string): BrowserNotificationState {
  if (display === 'granted') return 'granted';
  if (display === 'denied') return 'denied';
  return 'default';
}

async function ensureAndroidChannel(): Promise<void> {
  if (channelInitialized || !Capacitor.isNativePlatform()) return;
  try {
    await LocalNotifications.createChannel({
      id: ANDROID_CHANNEL_ID,
      name: 'Wichtige E-Mails',
      description: 'Benachrichtigungen für relevante und neue E-Mails in FokusMail',
      importance: 4,
      visibility: 0, // VISIBILITY_PRIVATE: hide sensitive mail content on lock screen
      vibration: true,
    });
    channelInitialized = true;
  } catch {
    /* ignore on unsupported platforms */
  }
}

export function getNotificationPermission(): BrowserNotificationState {
  if (Capacitor.isNativePlatform()) {
    return 'default';
  }
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function getNotificationPermissionAsync(): Promise<BrowserNotificationState> {
  if (Capacitor.isNativePlatform()) {
    try {
      const status = await LocalNotifications.checkPermissions();
      return mapNativePermission(status.display);
    } catch {
      return 'default';
    }
  }
  return getNotificationPermission();
}

export async function requestNotificationPermission(): Promise<BrowserNotificationState> {
  if (Capacitor.isNativePlatform()) {
    try {
      const status = await LocalNotifications.requestPermissions();
      if (status.display === 'granted') {
        await ensureAndroidChannel();
      }
      return mapNativePermission(status.display);
    } catch {
      return 'denied';
    }
  }
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    const result = await Notification.requestPermission();
    return result;
  } catch {
    return Notification.permission;
  }
}

export function isWithinQuietHours(settings: AppSettings, now = new Date()): boolean {
  if (!settings.quietHoursEnabled) return false;
  const [sh, sm] = settings.quietHoursStart.split(':').map(Number);
  const [eh, em] = settings.quietHoursEnd.split(':').map(Number);
  if ([sh, sm, eh, em].some((n) => Number.isNaN(n))) return false;

  const current = now.getHours() * 60 + now.getMinutes();
  const start = sh * 60 + sm;
  const end = eh * 60 + em;

  if (start <= end) {
    return current >= start && current < end;
  }
  // Overnight quiet hours (e.g., 22:00 – 07:00)
  return current >= start || current < end;
}

export function shouldNotifyForCategory(
  category: MailCategory,
  settings: AppSettings,
  smartCategory?: SmartCategory
): boolean {
  if (settings.notificationScope === 'off') return false;
  if (isWithinQuietHours(settings)) return false;
  if (settings.notificationScope === 'priority_only') {
    return smartCategory === 'priority';
  }
  if (settings.notificationScope === 'relevant' && category !== 'relevant') {
    return false;
  }
  return true;
}

export async function dispatchPushNotification(
  title: string,
  body: string,
  tag = 'fokuspost-mail'
): Promise<boolean> {
  // Native Android standalone APK path
  if (Capacitor.isNativePlatform()) {
    try {
      const perm = await LocalNotifications.checkPermissions();
      if (perm.display !== 'granted') return false;
      await ensureAndroidChannel();
      await LocalNotifications.schedule({
        notifications: [
          {
            id: nativeNotificationSeq++,
            title,
            body,
            channelId: ANDROID_CHANNEL_ID,
            smallIcon: 'ic_stat_fokuspost',
            extra: {tag},
          },
        ],
      });
      return true;
    } catch {
      return false;
    }
  }

  // Web / PWA path
  if (getNotificationPermission() !== 'granted') return false;

  const options: NotificationOptions = {
    body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag,
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && 'showNotification' in reg) {
        await reg.showNotification(title, options);
        return true;
      }
    }
    new Notification(title, options);
    return true;
  } catch {
    try {
      new Notification(title, options);
      return true;
    } catch {
      return false;
    }
  }
}
