/**
 * Verwaltung von Push-Benachrichtigungen (Web, Electron & Capacitor):
 * Berechtigungsabfrage, Ruhezeiten, Kategorie-Filterung, Deduplizierung und Auslieferung.
 */
import {Capacitor} from '@capacitor/core';
import {LocalNotifications} from '@capacitor/local-notifications';
import {AppSettings, MailCategory, MailMessage, SmartCategory} from '../types/mail';
import {dispatchDesktopNotification, isDesktopApp} from './desktop';
import {messageIdPrefix} from './mailboxes';

export type BrowserNotificationState = 'granted' | 'denied' | 'default' | 'unsupported';

const ANDROID_CHANNEL_ID = 'fokusmail_mail';
let channelInitialized = false;
let nativeNotificationSeq = Math.floor(Date.now() % 1_000_000_000);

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
  if (isDesktopApp()) {
    return 'granted';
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
  if (isDesktopApp()) {
    return 'granted';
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

/** Extracts the numeric IMAP UID for a message belonging to the given account/mailbox. */
export function parseMailboxUid(id: string, accountId: string, path: string): number | undefined {
  const prefix = messageIdPrefix(accountId, path);
  if (!id.startsWith(prefix)) return undefined;
  const rest = id.slice(prefix.length);
  if (!/^\d{1,20}$/.test(rest)) return undefined;
  const num = Number(rest);
  return Number.isSafeInteger(num) ? num : undefined;
}

export interface IncomingNotificationCandidate {
  message: MailMessage;
  mailboxPath: string;
  /** True when this sync started with an existing local mailbox baseline (not initial load). */
  hasBaseline: boolean;
  /** Highest IMAP UID known for this mailbox before the current sync run started. */
  baselineHighestUid?: number;
  /** Newest message timestamp (ms) known before the current sync run started. */
  baselineNewestAtMs?: number;
}

/**
 * Selects only genuinely newly arrived, unread inbox messages that match the user's
 * notification settings. Initial syncs, load-more calls, gap-filled older UIDs, read mails,
 * non-inbox folders, and already-notified message IDs are strictly excluded.
 */
export function selectIncomingForNotification(
  candidates: IncomingNotificationCandidate[],
  settings: AppSettings,
  alreadyNotifiedIds: ReadonlySet<string>,
  options?: {loadMore?: boolean}
): MailMessage[] {
  if (options?.loadMore) return [];
  if (settings.notificationScope === 'off') return [];
  if (isWithinQuietHours(settings)) return [];

  const result: MailMessage[] = [];
  const seenInBatch = new Set<string>();

  for (const c of candidates) {
    const msg = c.message;
    if (!c.hasBaseline) continue;
    if (msg.folder !== 'inbox' || msg.isRead) continue;
    if (alreadyNotifiedIds.has(msg.id) || seenInBatch.has(msg.id)) continue;
    if (!shouldNotifyForCategory(msg.category, settings, msg.smartCategory)) continue;

    const uid = parseMailboxUid(msg.id, msg.accountId, c.mailboxPath);
    let isStrictlyNew = false;

    if (uid !== undefined && c.baselineHighestUid !== undefined && Number.isFinite(c.baselineHighestUid)) {
      isStrictlyNew = uid > c.baselineHighestUid;
    } else if (c.baselineNewestAtMs !== undefined && Number.isFinite(c.baselineNewestAtMs)) {
      const msgTimeMs = Date.parse(msg.receivedAt);
      isStrictlyNew = Number.isFinite(msgTimeMs) && msgTimeMs > c.baselineNewestAtMs;
    }

    if (!isStrictlyNew) continue;
    seenInBatch.add(msg.id);
    result.push(msg);
  }

  return result;
}

/** Send each incoming message as its own notification, carrying its exact local identity. */
export async function dispatchIncomingMailNotification(
  message: MailMessage,
  showPreview: boolean
): Promise<boolean> {
  const title = showPreview
    ? message.fromName || message.fromEmail || 'Neue E-Mail'
    : 'FokusMail · Neue E-Mail';
  const body = showPreview
    ? message.subject || '(Kein Betreff)'
    : 'Eine neue Nachricht ist eingegangen.';
  return dispatchPushNotification(title, body, `fokusmail-mail-${message.id}`, message.id);
}

/** Extract only an explicit message identity from a notification action. */
export function notificationMessageId(extra: unknown): string | null {
  if (!extra || typeof extra !== 'object' || !('messageId' in extra)) return null;
  const id = extra.messageId;
  return typeof id === 'string' && id.trim().length > 0 ? id : null;
}

/**
 * Builds a concise push notification title and body for one or more newly arrived emails.
 */
export function formatIncomingNotification(
  messages: MailMessage[],
  showPreview: boolean
): {title: string; body: string} {
  if (messages.length <= 1) {
    const first = messages[0];
    return {
      title: 'FokusMail · Neue E-Mail',
      body: showPreview && first
        ? `${first.fromName}: ${first.subject}`
        : 'Eine neue Nachricht ist eingegangen.',
    };
  }
  const first = messages[0];
  const extra = messages.length - 1;
  return {
    title: `FokusMail · ${messages.length} neue E-Mails`,
    body: showPreview && first
      ? `${first.fromName}: ${first.subject} (+${extra} weitere)`
      : `${messages.length} neue Nachrichten sind eingegangen.`,
  };
}

export async function dispatchPushNotification(
  title: string,
  body: string,
  tag = 'fokusmail-mail',
  messageId?: string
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
            smallIcon: 'ic_stat_fokusmail',
            extra: {tag, ...(messageId ? {messageId} : {})},
          },
        ],
      });
      return true;
    } catch {
      return false;
    }
  }

  // Native Electron Linux desktop path
  if (isDesktopApp()) {
    return dispatchDesktopNotification(title, body);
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
