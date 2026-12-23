import {describe, expect, it} from 'vitest';
import {
  getRelatedThreadMessages,
  getThreadKey,
  groupMessagesIntoThreads,
  normalizeThreadSubject,
} from '../threads';
import type {MailMessage} from '../../types/mail';

function makeMsg(id: string, patch: Partial<MailMessage> = {}): MailMessage {
  return {
    id,
    accountId: 'acc1',
    fromName: 'Absender',
    fromEmail: 'sender@beispiel.de',
    toEmail: 'ich@posteo.de',
    subject: 'Termin Abstimmung',
    preview: 'Text',
    body: 'Text',
    receivedAt: '2026-12-20T10:00:00.000Z',
    folder: 'inbox',
    category: 'relevant',
    categoryScore: 80,
    categoryReason: 'Test',
    categorySource: 'rule',
    isRead: true,
    isStarred: false,
    attachments: [],
    ...patch,
  };
}

describe('normalizeThreadSubject', () => {
  it('strips repeated German/English prefixes and leading bracket tags', () => {
    expect(normalizeThreadSubject('Re: AW: Fwd: [Team] Projekt  Alpha')).toBe('projekt alpha');
    expect(normalizeThreadSubject('WG: Re[2]: Antwort: Angebot 2026')).toBe('angebot 2026');
  });
});

describe('getThreadKey', () => {
  it('returns null for short or generic subjects and scopes by accountId', () => {
    expect(getThreadKey({accountId: 'a1', subject: 'Hi'})).toBeNull();
    expect(getThreadKey({accountId: 'a1', subject: 'Re: Test'})).toBeNull();
    expect(getThreadKey({accountId: 'a1', subject: 'Re: Vertrag Q1'})).toBe('a1::vertrag q1');
  });
});

describe('groupMessagesIntoThreads', () => {
  it('groups matching subjects per account and picks newest message as latest', () => {
    const m1 = makeMsg('1', {
      subject: 'Quartalsbericht 2026',
      receivedAt: '2026-12-19T08:00:00.000Z',
      isRead: true,
    });
    const m2 = makeMsg('2', {
      subject: 'AW: Quartalsbericht 2026',
      receivedAt: '2026-12-20T12:00:00.000Z',
      isRead: false,
      attachments: [{id: 'a', name: 'q.pdf', sizeLabel: '10 KB', mimeType: 'application/pdf'}],
    });
    const m3 = makeMsg('3', {
      accountId: 'acc2',
      subject: 'Quartalsbericht 2026',
      receivedAt: '2026-12-20T09:00:00.000Z',
    });
    const m4 = makeMsg('4', {subject: 'Info'});

    const groups = groupMessagesIntoThreads([m2, m1, m3, m4]);
    expect(groups).toHaveLength(3);
    expect(groups[0].totalCount).toBe(2);
    expect(groups[0].latest.id).toBe('2');
    expect(groups[0].unreadCount).toBe(1);
    expect(groups[0].hasAttachments).toBe(true);
    expect(groups[0].olderMessages.map((m) => m.id)).toEqual(['1']);
    expect(groups[1].totalCount).toBe(1);
    expect(groups[2].totalCount).toBe(1);
  });
});

describe('getRelatedThreadMessages', () => {
  it('returns related non-trash/non-spam messages oldest-first including sent replies', () => {
    const target = makeMsg('3', {
      subject: 'Re: Urlaubsplanung',
      receivedAt: '2026-12-21T10:00:00.000Z',
    });
    const olderInbox = makeMsg('1', {
      subject: 'Urlaubsplanung',
      receivedAt: '2026-12-19T10:00:00.000Z',
    });
    const sentReply = makeMsg('2', {
      subject: 'AW: Urlaubsplanung',
      folder: 'sent',
      receivedAt: '2026-12-20T10:00:00.000Z',
    });
    const trashed = makeMsg('4', {
      subject: 'Urlaubsplanung',
      folder: 'trash',
      receivedAt: '2026-12-18T10:00:00.000Z',
    });

    expect(
      getRelatedThreadMessages(target, [target, sentReply, trashed, olderInbox]).map((m) => m.id)
    ).toEqual(['1', '2']);
  });

  it('groups messages linked by Message-ID / In-Reply-To / References even when subjects change', () => {
    const first = makeMsg('r1', {
      subject: 'Erstkontakt',
      messageId: '<one@example.de>',
      receivedAt: '2026-12-19T08:00:00.000Z',
    });
    const second = makeMsg('r2', {
      subject: 'Neuer Titel nach Rückfrage',
      messageId: '<two@example.de>',
      inReplyTo: '<one@example.de>',
      receivedAt: '2026-12-20T08:00:00.000Z',
    });
    const third = makeMsg('r3', {
      subject: 'Finale Rückmeldung',
      references: ['<one@example.de>', '<two@example.de>'],
      receivedAt: '2026-12-21T08:00:00.000Z',
    });

    const groups = groupMessagesIntoThreads([third, first, second]);
    expect(groups).toHaveLength(1);
    expect(groups[0].totalCount).toBe(3);
    expect(groups[0].latest.id).toBe('r3');
    expect(getRelatedThreadMessages(third, [first, second, third]).map((m) => m.id)).toEqual([
      'r1',
      'r2',
    ]);
  });
});
