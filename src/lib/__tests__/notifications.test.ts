import {describe, expect, it} from 'vitest';
import {
  formatIncomingNotification,
  isWithinQuietHours,
  parseMailboxUid,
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
  it('supports overnight quiet hours', () => {
    const s = {...BASE_SETTINGS, quietHoursEnabled: true, quietHoursStart: '22:00', quietHoursEnd: '07:00'};
    expect(isWithinQuietHours(s, new Date('2026-12-21T23:30:00'))).toBe(true);
    expect(isWithinQuietHours(s, new Date('2026-12-21T06:15:00'))).toBe(true);
    expect(isWithinQuietHours(s, new Date('2026-12-21T12:00:00'))).toBe(false);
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

  it('never notifies on initial sync without baseline or during loadMore', () => {
    const msg = makeMsg({id: 'imap-acc1-101'});
    expect(
      selectIncomingForNotification([makeCandidate(msg, {hasBaseline: false})], BASE_SETTINGS, new Set())
    ).toEqual([]);
    expect(
      selectIncomingForNotification([makeCandidate(msg)], BASE_SETTINGS, new Set(), {loadMore: true})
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
