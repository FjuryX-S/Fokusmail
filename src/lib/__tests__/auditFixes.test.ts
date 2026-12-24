// @vitest-environment jsdom
import {webcrypto} from 'node:crypto';
import {beforeAll, describe, expect, it} from 'vitest';
import {buildSafeMailDocument} from '../htmlMailRenderer';
import {parseIcsEvents} from '../icsParser';
import {inspectLinkSafety} from '../intelligence';
import {buildEmlContent} from '../mailStandards';
import {importEncryptedBackup} from '../secureStorage';
import {EMPTY_SYNC_STATE, reconcileServerFlags} from '../serverSync';
import type {MailAccount, MailMessage} from '../../types/mail';

beforeAll(() => {
  Object.defineProperty(globalThis, 'crypto', {value: webcrypto, configurable: true});
  Object.defineProperty(window, 'crypto', {value: webcrypto, configurable: true});
});

const makeMessage = (overrides: Partial<MailMessage> = {}): MailMessage =>
  ({
    id: 'imap-acc1-42',
    accountId: 'acc1',
    fromName: 'Sender',
    fromEmail: 'sender@example.com',
    toEmail: 'me@example.com',
    subject: 'Test',
    preview: 'Preview',
    body: 'Body',
    timestamp: '2026-01-01T10:00:00.000Z',
    folder: 'inbox',
    category: 'relevant',
    isRead: false,
    isStarred: false,
    score: 80,
    scoreReasons: [],
    attachments: [],
    ...overrides,
  }) as MailMessage;

const makeAccount = (): MailAccount =>
  ({
    id: 'acc1',
    displayName: 'Test',
    email: 'me@example.com',
    color: '#1A5F9E',
    imapHost: 'imap.example.com',
    imapPort: 993,
    smtpHost: 'smtp.example.com',
    smtpPort: 465,
    isConnected: true,
    useDemoData: false,
  }) as unknown as MailAccount;

describe('Sicherheits- & Audit-Korrekturen', () => {
  it('importEncryptedBackup verwendet die gespeicherte Iterationsanzahl aus der Datei', async () => {
    const salt = webcrypto.getRandomValues(new Uint8Array(16));
    const iv = webcrypto.getRandomValues(new Uint8Array(12));
    const iterations = 120_000;
    const password = 'test-passphrase-123';
    const baseKey = await webcrypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(password),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    const key = await webcrypto.subtle.deriveKey(
      {name: 'PBKDF2', salt, iterations, hash: 'SHA-256'},
      baseKey,
      {name: 'AES-GCM', length: 256},
      false,
      ['encrypt']
    );
    const payload = {hello: 'fokusmail'};
    const ct = await webcrypto.subtle.encrypt(
      {name: 'AES-GCM', iv},
      key,
      new TextEncoder().encode(JSON.stringify(payload))
    );
    const envelope = {
      format: 'fokusmail-backup',
      version: 1,
      iterations,
      salt: Buffer.from(salt).toString('base64'),
      iv: Buffer.from(iv).toString('base64'),
      ct: Buffer.from(ct).toString('base64'),
    };
    const result = await importEncryptedBackup<typeof payload>(JSON.stringify(envelope), password);
    expect(result).toEqual(payload);
  });

  it('reconcileServerFlags schützt unbestätigte Verschiebungen in eigene Ordner', () => {
    const msg = makeMessage({
      folder: 'archive',
      moveTo: {folder: 'archive', path: 'Archiv/Rechnungen'},
    });
    const res = reconcileServerFlags({
      messages: [msg],
      account: makeAccount(),
      mailboxPath: 'INBOX',
      checkedUids: ['42'],
      serverStates: [],
      removeMissing: true,
      state: EMPTY_SYNC_STATE,
    });
    expect(res.removedCount).toBe(0);
    expect(res.messages).toHaveLength(1);
    expect(res.messages[0].id).toBe('imap-acc1-42');
  });

  it('inspectLinkSafety bereinigt Steuerzeichen in mailto/tel und erkennt user@host-Täuschung', () => {
    const mailto = inspectLinkSafety('mailto:a@example.com\r\nBcc:evil@example.com');
    expect(mailto.normalizedUrl).not.toMatch(/[\r\n\0]/);

    const mismatch = inspectLinkSafety(
      'https://totally-different.example/login',
      'https://sparkasse.de@evil-phish.example/verify'
    );
    expect(mismatch.isMismatch).toBe(true);
    expect(mismatch.risk).toBe('danger');
  });

  it('buildSafeMailDocument entfernt position: fixed/sticky und Backslash/Newline-Tricks in url()', () => {
    const doc = buildSafeMailDocument(
      `<style>.overlay{position:fixed;background:url("java\\nscript:alert(1)");}.bar{position:sticky !important;}</style><div class="overlay">Test</div>`,
      {allowExternalImages: false, isDarkMode: false}
    );
    expect(doc.srcDoc).not.toMatch(/position\s*:\s*fixed/i);
    expect(doc.srcDoc).not.toMatch(/position\s*:\s*sticky/i);
    expect(doc.srcDoc).not.toMatch(/javascript:/i);
  });

  it('parseIcsEvents entfernt CR/LF/NUL-Steuerzeichen aus Betreff und Organisator', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:ev-1\\r\\nInjected:yes',
      'SUMMARY:Meeting\\nBcc:evil@example.com',
      'ORGANIZER;CN=Chef\\nInjected:mailto:chef@example.com',
      'DTSTART:20260601T100000Z',
      'DTEND:20260601T110000Z',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    const [ev] = parseIcsEvents(ics);
    expect(ev).toBeDefined();
    expect(ev.summary).not.toMatch(/[\r\n\0]/);
    expect(ev.organizer).not.toMatch(/[\r\n\0]/);
  });

  it('buildEmlContent erzeugt eindeutige MIME-Grenzen', () => {
    const msg = makeMessage({bodyHtml: '<p>Hallo</p>'});
    const b1 = /boundary="([^"]+)"/.exec(buildEmlContent(msg))?.[1];
    const b2 = /boundary="([^"]+)"/.exec(buildEmlContent(msg))?.[1];
    expect(b1).toBeTruthy();
    expect(b2).toBeTruthy();
    expect(b1).not.toBe(b2);
  });
});
