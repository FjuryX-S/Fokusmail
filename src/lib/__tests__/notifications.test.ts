import {beforeEach, describe, expect, it, vi} from 'vitest';

const h = vi.hoisted(() => ({
  isNativePlatform: vi.fn(() => false),
  checkPermissions: vi.fn(async () => ({display: 'granted'})),
  requestPermissions: vi.fn(async () => ({display: 'granted'})),
  createChannel: vi.fn(async () => undefined),
  schedule: vi.fn(async () => undefined),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {isNativePlatform: h.isNativePlatform},
}));

vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    checkPermissions: h.checkPermissions,
    requestPermissions: h.requestPermissions,
    createChannel: h.createChannel,
    schedule: h.schedule,
  },
}));

import {
  dispatchPushNotification,
  dispatchIncomingMailNotification,
  notificationMessageId,
  formatIncomingNotification,
  getNotificationPermission,
  getNotificationPermissionAsync,
  isWithinQuietHours,
  parseMailboxUid,
  requestNotificationPermission,
  selectIncomingForNotification,
  shouldNotifyForCategory,
  type IncomingNotificationCandidate,
} from '../notifications';
import type {AppSettings, MailMessage} from '../../types/mail';

const BASE_SETTINGS: AppSettings = {
  themeMode: 'light',
  accent: 'ocean',
  compactDensity: false,
  showAvatars: true,
  showCategoryReason: true,
  focusedInboxEnabled: true,
  sortingSensitivity: 'balanced',
  alwaysApplyMoveToSender: true,
  visibleViews: ['relevant', 'other'],
  viewOrder: ['relevant', 'other'],
  followUpDays: 3,
  notificationScope: 'all',
  notificationPreview: true,
  soundEnabled: true,
  quietHoursEnabled: false,
  quietHoursStart: '22:00',
  quietHoursEnd: '07:00',
  swipeRight: 'archive',
  swipeLeft: 'delete',
  powerSaver: false,
  blockExternalImages: true,
  localAssistantEnabled: true,
};

function makeMsg(overrides: Partial<MailMessage> = {}): MailMessage {
  return {
    id: 'imap-acc1-101',
    accountId: 'acc1',
    fromName: 'Anna Schmidt',
    fromEmail: 'anna@example.de',
    toEmail: 'ich@example.de',
    subject: 'Projektupdate',
    preview: 'Hallo...',
    body: 'Hallo Welt',
    receivedAt: '2026-12-21T10:00:00.000Z',
    folder: 'inbox',
    category: 'relevant',
    smartCategory: 'relevant',
    categoryScore: 80,
    categoryReason: 'Direkte Nachricht',
    categorySource: 'smart',
    isRead: false,
    isStarred: false,
    hasUnsubscribeHeader: false,
    hasExternalImages: false,
    attachments: [],
    ...overrides,
  };
}

function makeCandidate(
  msg: MailMessage,
  overrides: Partial<IncomingNotificationCandidate> = {}
): IncomingNotificationCandidate {
  return {
    message: msg,
    mailboxPath: 'INBOX',
    hasBaseline: true,
    baselineHighestUid: 100,
    baselineNewestAtMs: Date.parse('2026-12-21T09:00:00.000Z'),
    ...overrides,
  };
}

describe('parseMailboxUid', () => {
  it('parses inbox and non-inbox UIDs matching messageIdPrefix', () => {
    expect(parseMailboxUid('imap-acc1-1234', 'acc1', 'INBOX')).toBe(1234);
    expect(parseMailboxUid('imap-acc1-999', 'acc2', 'INBOX')).toBeUndefined();
    expect(parseMailboxUid('imap-acc1-m123~45', 'acc1', 'INBOX')).toBeUndefined();
    expect(parseMailboxUid('sent-123456', 'acc1', 'INBOX')).toBeUndefined();
  });
});

describe('isWithinQuietHours', () => {
  it('supports overnight and daytime quiet hours', () => {
    const overnight = {...BASE_SETTINGS, quietHoursEnabled: true, quietHoursStart: '22:00', quietHoursEnd: '07:00'};
    expect(isWithinQuietHours(overnight, new Date('2026-12-21T23:30:00'))).toBe(true);
    expect(isWithinQuietHours(overnight, new Date('2026-12-21T06:15:00'))).toBe(true);
    expect(isWithinQuietHours(overnight, new Date('2026-12-21T12:00:00'))).toBe(false);

    const daytime = {...BASE_SETTINGS, quietHoursEnabled: true, quietHoursStart: '12:00', quietHoursEnd: '14:00'};
    expect(isWithinQuietHours(daytime, new Date('2026-12-21T13:00:00'))).toBe(true);
    expect(isWithinQuietHours(daytime, new Date('2026-12-21T15:00:00'))).toBe(false);

    const invalid = {...BASE_SETTINGS, quietHoursEnabled: true, quietHoursStart: 'xx:yy', quietHoursEnd: '14:00'};
    expect(isWithinQuietHours(invalid, new Date('2026-12-21T13:00:00'))).toBe(false);
  });
});

describe('shouldNotifyForCategory', () => {
  it('respects scope settings', () => {
    expect(shouldNotifyForCategory('relevant', {...BASE_SETTINGS, notificationScope: 'off'}, 'priority')).toBe(false);
    expect(shouldNotifyForCategory('relevant', {...BASE_SETTINGS, notificationScope: 'priority_only'}, 'relevant')).toBe(false);
    expect(shouldNotifyForCategory('relevant', {...BASE_SETTINGS, notificationScope: 'priority_only'}, 'priority')).toBe(true);
    expect(shouldNotifyForCategory('other', {...BASE_SETTINGS, notificationScope: 'relevant'}, 'newsletter')).toBe(false);
    expect(shouldNotifyForCategory('other', {...BASE_SETTINGS, notificationScope: 'all'}, 'newsletter')).toBe(true);
  });
});

describe('selectIncomingForNotification', () => {
  it('returns only strictly new unread inbox messages above baseline UID', () => {
    const oldGapFill = makeMsg({id: 'imap-acc1-88', subject: 'Alte Mail aus Lücke'});
    const alreadySeenUid = makeMsg({id: 'imap-acc1-100', subject: 'Bekannt'});
    const genuinelyNew = makeMsg({id: 'imap-acc1-101', subject: 'Wirklich neu'});
    const readNew = makeMsg({id: 'imap-acc1-102', isRead: true, subject: 'Schon gelesen'});
    const archiveNew = makeMsg({id: 'imap-acc1-103', folder: 'archive', subject: 'Archiviert'});

    const selected = selectIncomingForNotification(
      [oldGapFill, alreadySeenUid, genuinelyNew, readNew, archiveNew].map((m) => makeCandidate(m)),
      BASE_SETTINGS,
      new Set()
    );

    expect(selected.map((m) => m.id)).toEqual(['imap-acc1-101']);
  });

  it('never notifies on initial sync without baseline, during loadMore, or when muted', () => {
    const msg = makeMsg({id: 'imap-acc1-101'});
    expect(
      selectIncomingForNotification([makeCandidate(msg, {hasBaseline: false})], BASE_SETTINGS, new Set())
    ).toEqual([]);
    expect(
      selectIncomingForNotification([makeCandidate(msg)], BASE_SETTINGS, new Set(), {loadMore: true})
    ).toEqual([]);
    expect(
      selectIncomingForNotification([makeCandidate(msg)], {...BASE_SETTINGS, notificationScope: 'off'}, new Set())
    ).toEqual([]);
  });

  it('skips already notified message IDs and respects category scope', () => {
    const msg1 = makeMsg({id: 'imap-acc1-101'});
    const msg2 = makeMsg({id: 'imap-acc1-102', category: 'other', smartCategory: 'newsletter'});
    const msg3 = makeMsg({id: 'imap-acc1-103', category: 'relevant', smartCategory: 'relevant'});

    const selected = selectIncomingForNotification(
      [msg1, msg2, msg3].map((m) => makeCandidate(m)),
      {...BASE_SETTINGS, notificationScope: 'relevant'},
      new Set(['imap-acc1-101'])
    );

    expect(selected.map((m) => m.id)).toEqual(['imap-acc1-103']);
  });

  it('falls back to timestamp comparison when UID is unavailable', () => {
    const older = makeMsg({id: 'custom-1', receivedAt: '2026-12-21T08:00:00.000Z'});
    const newer = makeMsg({id: 'custom-2', receivedAt: '2026-12-21T09:30:00.000Z'});

    const selected = selectIncomingForNotification(
      [older, newer].map((m) => makeCandidate(m, {baselineHighestUid: undefined})),
      BASE_SETTINGS,
      new Set()
    );

    expect(selected.map((m) => m.id)).toEqual(['custom-2']);
  });

  it('still blocks older UIDs when highestUid persisted even if local inbox is empty', () => {
    const oldMail = makeMsg({id: 'imap-acc1-95'});
    const newMail = makeMsg({id: 'imap-acc1-105'});
    const selected = selectIncomingForNotification(
      [oldMail, newMail].map((m) => makeCandidate(m, {hasBaseline: true, baselineHighestUid: 100})),
      BASE_SETTINGS,
      new Set()
    );
    expect(selected.map((m) => m.id)).toEqual(['imap-acc1-105']);
  });
});

describe('formatIncomingNotification', () => {
  it('formats single and multiple incoming notifications with preview on/off', () => {
    const m1 = makeMsg({fromName: 'Max', subject: 'Termin'});
    const m2 = makeMsg({id: 'imap-acc1-102', fromName: 'Lisa', subject: 'Frage'});

    expect(formatIncomingNotification([m1], true)).toEqual({
      title: 'FokusMail · Neue E-Mail',
      body: 'Max: Termin',
    });
    expect(formatIncomingNotification([m1], false)).toEqual({
      title: 'FokusMail · Neue E-Mail',
      body: 'Eine neue Nachricht ist eingegangen.',
    });
    expect(formatIncomingNotification([m1, m2], true)).toEqual({
      title: 'FokusMail · 2 neue E-Mails',
      body: 'Max: Termin (+1 weitere)',
    });
    expect(formatIncomingNotification([m1, m2], false)).toEqual({
      title: 'FokusMail · 2 neue E-Mails',
      body: '2 neue Nachrichten sind eingegangen.',
    });
  });
});

describe('native and web notification bridge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.isNativePlatform.mockReturnValue(false);
    h.checkPermissions.mockResolvedValue({display: 'granted'});
    h.requestPermissions.mockResolvedValue({display: 'granted'});
  });

  it('handles native Android permission checks and dispatches notifications', async () => {
    h.isNativePlatform.mockReturnValue(true);
    expect(getNotificationPermission()).toBe('default');

    h.checkPermissions.mockResolvedValueOnce({display: 'denied'});
    expect(await getNotificationPermissionAsync()).toBe('denied');

    expect(await requestNotificationPermission()).toBe('granted');
    expect(h.createChannel).toHaveBeenCalledTimes(1);

    h.checkPermissions.mockResolvedValueOnce({display: 'granted'});
    expect(await dispatchPushNotification('Titel', 'Inhalt', 'tag-1')).toBe(true);
    expect(h.schedule).toHaveBeenCalledTimes(1);

    h.checkPermissions.mockResolvedValueOnce({display: 'denied'});
    expect(await dispatchPushNotification('Titel', 'Inhalt')).toBe(false);
    expect(h.schedule).toHaveBeenCalledTimes(1);
  });

  it('schedules a distinct, actionable native notification for each message', async () => {
    h.isNativePlatform.mockReturnValue(true);
    const first = makeMsg({id: 'imap-acc1-101', fromName: 'Anna', subject: 'Termin'});
    const second = makeMsg({id: 'imap-acc2-101', accountId: 'acc2', fromName: 'Ben', subject: 'Frage'});
    expect(await dispatchIncomingMailNotification(first, true)).toBe(true);
    expect(await dispatchIncomingMailNotification(second, false)).toBe(true);
    expect(h.schedule).toHaveBeenNthCalledWith(1, {notifications: [
      expect.objectContaining({title: 'Anna', body: 'Termin', extra: {tag: 'fokusmail-mail-imap-acc1-101', messageId: first.id}}),
    ]});
    expect(h.schedule).toHaveBeenNthCalledWith(2, {notifications: [
      expect.objectContaining({title: 'FokusMail · Neue E-Mail', body: 'Eine neue Nachricht ist eingegangen.', extra: {tag: 'fokusmail-mail-imap-acc2-101', messageId: second.id}}),
    ]});
    const calls = h.schedule.mock.calls as unknown as Array<[{notifications: Array<{id: number}>}]>;
    expect(calls[0][0].notifications[0].id).not.toBe(calls[1][0].notifications[0].id);
    expect(notificationMessageId({messageId: first.id})).toBe(first.id);
    expect(notificationMessageId({tag: 'test'})).toBeNull();
    expect(notificationMessageId({messageId: 123})).toBeNull();
  });

  it('handles web Notification API and ServiceWorker display path', async () => {
    const showNotification = vi.fn(async () => undefined);
    const NotificationCtor = vi.fn();
    Object.assign(NotificationCtor, {
      permission: 'granted',
      requestPermission: vi.fn(async () => 'granted'),
    });

    Object.defineProperty(globalThis, 'window', {
      value: {Notification: NotificationCtor},
      configurable: true,
    });
    Object.defineProperty(globalThis, 'Notification', {
      value: NotificationCtor,
      configurable: true,
    });
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        serviceWorker: {
          getRegistration: vi.fn(async () => ({showNotification})),
        },
      },
      configurable: true,
    });

    expect(getNotificationPermission()).toBe('granted');
    expect(await requestNotificationPermission()).toBe('granted');
    expect(await dispatchPushNotification('Neu', 'Hallo')).toBe(true);
    expect(showNotification).toHaveBeenCalledWith('Neu', expect.objectContaining({body: 'Hallo'}));

    // Fallback when no ServiceWorker registration is active
    Object.defineProperty(globalThis, 'navigator', {
      value: {},
      configurable: true,
    });
    expect(await dispatchPushNotification('Neu 2', 'Welt')).toBe(true);
    expect(NotificationCtor).toHaveBeenCalledWith('Neu 2', expect.objectContaining({body: 'Welt'}));
  });

  it('returns unsupported when Notification API is absent', async () => {
    Object.defineProperty(globalThis, 'window', {value: {}, configurable: true});
    expect(getNotificationPermission()).toBe('unsupported');
    expect(await requestNotificationPermission()).toBe('unsupported');
    expect(await dispatchPushNotification('Test', 'Text')).toBe(false);
  });
});
