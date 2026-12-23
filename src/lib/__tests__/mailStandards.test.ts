// @vitest-environment jsdom
import {describe, expect, it} from 'vitest';
import {
  buildEmlContent,
  buildReplyThreadingHeaders,
  detectPgpStatus,
  htmlToPlainText,
  normalizeMessageId,
  parseListUnsubscribeHeader,
  parseMailtoUrl,
  parseReferencesHeader,
  sanitizeOutgoingHtml,
} from '../mailStandards';
import type {MailMessage} from '../../types/mail';

describe('mailStandards', () => {
  it('parses RFC 2369/8058 List-Unsubscribe safely and ignores unsafe schemes', () => {
    const info = parseListUnsubscribeHeader(
      '<javascript:alert(1)>, <https://news.example.de/unsub?id=42>, <mailto:unsub@example.de?subject=Bye>',
      'List-Unsubscribe=One-Click'
    );
    expect(info.httpsUrl).toBe('https://news.example.de/unsub?id=42');
    expect(info.mailtoUrl).toBe('mailto:unsub@example.de?subject=Bye');
    expect(info.oneClickPost).toBe(true);

    const httpOnly = parseListUnsubscribeHeader('<http://insecure.example.de/unsub>');
    expect(httpOnly.httpsUrl).toBeUndefined();
    expect(httpOnly.oneClickPost).toBe(false);
  });

  it('normalizes Message-IDs and builds RFC 5322 reply threading headers', () => {
    expect(normalizeMessageId('abc.123@posteo.de')).toBe('<abc.123@posteo.de>');
    expect(normalizeMessageId('<abc.123@posteo.de>\r\n')).toBe('<abc.123@posteo.de>');
    expect(normalizeMessageId('not valid')).toBeUndefined();

    const refs = parseReferencesHeader('<a@x.de> <b@x.de> <a@x.de>');
    expect(refs).toEqual(['<a@x.de>', '<b@x.de>']);

    const reply = buildReplyThreadingHeaders({
      messageId: '<c@x.de>',
      references: ['<a@x.de>', '<b@x.de>'],
    });
    expect(reply.inReplyTo).toBe('<c@x.de>');
    expect(reply.references).toEqual(['<a@x.de>', '<b@x.de>', '<c@x.de>']);
  });

  it('detects OpenPGP encrypted and signed messages', () => {
    expect(
      detectPgpStatus({body: '-----BEGIN PGP MESSAGE-----\n...'}).isEncrypted
    ).toBe(true);
    expect(
      detectPgpStatus({rawHeaders: 'Content-Type: multipart/encrypted; protocol="application/pgp-encrypted"'})
        .isEncrypted
    ).toBe(true);
    expect(
      detectPgpStatus({body: '-----BEGIN PGP SIGNED MESSAGE-----\nHallo'}).isSigned
    ).toBe(true);
    expect(detectPgpStatus({body: 'Normale Mail'}).isEncrypted).toBe(false);
  });

  it('builds valid RFC 5322 .eml export content', () => {
    const msg: MailMessage = {
      id: 'm1',
      accountId: 'a1',
      fromName: 'Max Muster',
      fromEmail: 'max@example.de',
      toEmail: 'ich@posteo.de',
      subject: 'Test Export',
      preview: 'Hallo',
      body: 'Zeile 1\nZeile 2',
      messageId: '<msg1@example.de>',
      receivedAt: '2026-05-01T10:00:00.000Z',
      folder: 'inbox',
      category: 'relevant',
      categoryScore: 80,
      categoryReason: 'Test',
      categorySource: 'rule',
      isRead: true,
      isStarred: false,
      attachments: [],
    };
    const eml = buildEmlContent(msg);
    expect(eml).toContain('Subject: Test Export\r\n');
    expect(eml).toContain('Message-ID: <msg1@example.de>\r\n');
    expect(eml).toContain('Zeile 1\r\nZeile 2');
  });

  it('sanitizes outgoing rich-text HTML and converts to plain text', () => {
    const dirty = '<p>Hallo <b>Welt</b><script>alert(1)</script><a href="javascript:bad()">x</a></p>';
    const clean = sanitizeOutgoingHtml(dirty);
    expect(clean).toContain('<b>Welt</b>');
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('javascript:');
    expect(htmlToPlainText('<p>Hallo<br>Welt</p><ul><li>Eins</li></ul>')).toBe('Hallo\nWelt\n• Eins');
  });

  it('parses mailto URLs cleanly', () => {
    const parsed = parseMailtoUrl('mailto:info@posteo.de?cc=a@b.de&subject=Hallo%20Welt&body=Test');
    expect(parsed).toEqual({
      to: 'info@posteo.de',
      cc: 'a@b.de',
      bcc: '',
      subject: 'Hallo Welt',
      body: 'Test',
    });
    expect(parseMailtoUrl('https://example.de')).toBeNull();
  });
});
