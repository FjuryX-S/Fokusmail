import {describe, expect, it} from 'vitest';
import {
  applyContactSuggestion,
  buildReplyComposeDraft,
  computeReplyAllCc,
  extractContacts,
  filterContactSuggestions,
  formatBytesLabel,
  hasReplyAllRecipients,
  MAX_OUTGOING_ATTACHMENTS,
  MAX_SINGLE_ATTACHMENT_BYTES,
  MAX_TOTAL_ATTACHMENT_BYTES,
  sanitizeAttachmentFilename,
  validateOutgoingAttachmentLimits,
} from '../mailCompose';
import type {MailMessage} from '../../types/mail';

function makeMsg(patch: Partial<MailMessage> = {}): MailMessage {
  return {
    id: 'm1',
    accountId: 'acc1',
    fromName: 'Anna Beispiel',
    fromEmail: 'anna@beispiel.de',
    toEmail: 'ich@posteo.de, bob@beispiel.de',
    cc: 'carla@beispiel.de, Anna@Beispiel.de',
    subject: 'Projektplanung',
    preview: 'Hallo',
    body: 'Erste Zeile\nZweite Zeile',
    receivedAt: '2026-12-20T10:00:00.000Z',
    folder: 'inbox',
    category: 'relevant',
    categoryScore: 90,
    categoryReason: 'Kontakt',
    categorySource: 'rule',
    isRead: false,
    isStarred: false,
    attachments: [],
    ...patch,
  };
}

describe('formatBytesLabel', () => {
  it('formats bytes, kilobytes, and megabytes in German style', () => {
    expect(formatBytesLabel(0)).toBe('0 B');
    expect(formatBytesLabel(512)).toBe('512 B');
    expect(formatBytesLabel(2048)).toBe('2,0 KB');
    expect(formatBytesLabel(12_000)).toBe('12 KB');
    expect(formatBytesLabel(2.5 * 1024 * 1024)).toBe('2,5 MB');
  });
});

describe('sanitizeAttachmentFilename', () => {
  it('strips paths, quotes, and control chars', () => {
    expect(sanitizeAttachmentFilename('../../dir/Rechnung "2026".pdf')).toBe(
      'Rechnung _2026_.pdf'
    );
    expect(sanitizeAttachmentFilename('a\r\nb\x00c.txt')).toBe('a__b_c.txt');
    expect(sanitizeAttachmentFilename('   ')).toBe('anhang');
  });
});

describe('Reply All & compose draft builder', () => {
  it('computes deduplicated CC list excluding self and sender', () => {
    const msg = makeMsg();
    expect(computeReplyAllCc(msg, 'ich@posteo.de')).toEqual([
      'bob@beispiel.de',
      'carla@beispiel.de',
    ]);
    expect(hasReplyAllRecipients(msg, 'ich@posteo.de')).toBe(true);
    expect(
      hasReplyAllRecipients(makeMsg({toEmail: 'ich@posteo.de', cc: undefined}), 'ich@posteo.de')
    ).toBe(false);
  });

  it('builds reply, replyAll, and forward drafts cleanly', () => {
    const msg = makeMsg();
    const acc = {id: 'acc1', email: 'ich@posteo.de'};

    const reply = buildReplyComposeDraft(msg, acc, 'reply');
    expect(reply.to).toBe('anna@beispiel.de');
    expect(reply.cc).toBe('');
    expect(reply.subject).toBe('Re: Projektplanung');
    expect(reply.body).toContain('> Erste Zeile');

    const replyAll = buildReplyComposeDraft(msg, acc, 'replyAll');
    expect(replyAll.cc).toBe('bob@beispiel.de, carla@beispiel.de');
    expect(buildReplyComposeDraft(makeMsg({subject: 'AW: Plan'}), acc, 'reply').subject).toBe(
      'AW: Plan'
    );

    const fwd = buildReplyComposeDraft(msg, acc, 'forward');
    expect(fwd.to).toBe('');
    expect(fwd.subject).toBe('Fwd: Projektplanung');
    expect(fwd.body).toContain('Weitergeleitete Nachricht');
  });
});

describe('Contact suggestions', () => {
  const messages: MailMessage[] = [
    makeMsg({
      id: '1',
      fromName: 'Max Muster',
      fromEmail: 'max@firma.de',
      toEmail: 'ich@posteo.de',
      cc: undefined,
      receivedAt: '2026-12-20T10:00:00.000Z',
    }),
    makeMsg({
      id: '2',
      fromName: 'Max Muster',
      fromEmail: 'max@firma.de',
      toEmail: 'ich@posteo.de',
      cc: 'lena@team.de',
      receivedAt: '2026-12-21T10:00:00.000Z',
    }),
    makeMsg({
      id: '3',
      fromName: 'Shop',
      fromEmail: 'noreply@shop.example',
      toEmail: 'ich@posteo.de',
      cc: undefined,
    }),
  ];

  it('extracts ranked contacts excluding own address and noreply senders', () => {
    const contacts = extractContacts(messages, [{email: 'ich@posteo.de'}]);
    expect(contacts.map((c) => c.email)).toEqual(['max@firma.de', 'lena@team.de']);
    expect(contacts[0].count).toBe(2);
    expect(contacts[0].name).toBe('Max Muster');
  });

  it('filters and applies suggestion on the active comma-separated token', () => {
    const contacts = extractContacts(messages, [{email: 'ich@posteo.de'}]);
    expect(filterContactSuggestions(contacts, 'ma').map((c) => c.email)).toEqual(['max@firma.de']);
    expect(filterContactSuggestions(contacts, 'max@firma.de, le').map((c) => c.email)).toEqual([
      'lena@team.de',
    ]);
    expect(applyContactSuggestion('max@firma.de, le', 'lena@team.de')).toBe(
      'max@firma.de, lena@team.de'
    );
    expect(applyContactSuggestion('ma', 'max@firma.de')).toBe('max@firma.de');
  });
});

describe('validateOutgoingAttachmentLimits', () => {
  it('enforces max count, single size, and total size', () => {
    expect(validateOutgoingAttachmentLimits([], 1024)).toBeNull();
    expect(
      validateOutgoingAttachmentLimits(
        Array.from({length: MAX_OUTGOING_ATTACHMENTS}, () => ({sizeBytes: 10})),
        10
      )
    ).toContain('Maximal');
    expect(validateOutgoingAttachmentLimits([], MAX_SINGLE_ATTACHMENT_BYTES + 1)).toContain(
      'Einzelne'
    );
    expect(
      validateOutgoingAttachmentLimits(
        [{sizeBytes: MAX_TOTAL_ATTACHMENT_BYTES - 10}],
        20
      )
    ).toContain('Gesamtgröße');
  });
});
