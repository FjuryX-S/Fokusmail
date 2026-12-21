import {describe, expect, it} from 'vitest';
import {
  detectProviderFromEmail,
  getProviderById,
  PROVIDER_PROFILES,
} from '../providers';
import type {ProviderId} from '../../types/mail';

describe('PROVIDER_PROFILES', () => {
  it('uses unique IDs and strictly encrypted IMAP/SMTP ports', () => {
    const ids = new Set<string>();
    for (const p of PROVIDER_PROFILES) {
      expect(ids.has(p.id)).toBe(false);
      ids.add(p.id);
      expect(p.imapPort).toBe(993);
      expect([465, 587]).toContain(p.smtpPort);
      expect(['SSL/TLS', 'STARTTLS']).toContain(p.encryption);
      expect(p.accentHex).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
  });

  it('has non-empty hosts for every preset provider except custom', () => {
    for (const p of PROVIDER_PROFILES) {
      if (p.id === 'custom') {
        expect(p.imapHost).toBe('');
        expect(p.smtpHost).toBe('');
      } else {
        expect(p.imapHost.length).toBeGreaterThan(3);
        expect(p.smtpHost.length).toBeGreaterThan(3);
        expect(p.domains.length).toBeGreaterThan(0);
      }
    }
  });
});

describe('getProviderById', () => {
  it.each([
    ['gmail', 'imap.gmail.com'],
    ['outlook', 'outlook.office365.com'],
    ['icloud', 'imap.mail.me.com'],
    ['gmx', 'imap.gmx.net'],
    ['webde', 'imap.web.de'],
    ['tonline', 'secureimap.t-online.de'],
    ['posteo', 'posteo.de'],
    ['yahoo', 'imap.mail.yahoo.com'],
    ['custom', ''],
  ] as Array<[ProviderId, string]>)('returns profile for %s', (id, host) => {
    const profile = getProviderById(id);
    expect(profile.id).toBe(id);
    expect(profile.imapHost).toBe(host);
  });

  it('falls back to custom for unknown provider IDs', () => {
    expect(getProviderById('unknown' as ProviderId).id).toBe('custom');
  });
});

describe('detectProviderFromEmail', () => {
  it.each([
    ['max@gmail.com', 'gmail'],
    ['MAX@GOOGLEMAIL.COM', 'gmail'],
    ['  anna@outlook.de  ', 'outlook'],
    ['user@hotmail.com', 'outlook'],
    ['user@live.de', 'outlook'],
    ['user@icloud.com', 'icloud'],
    ['user@me.com', 'icloud'],
    ['user@gmx.at', 'gmx'],
    ['user@gmx.ch', 'gmx'],
    ['user@web.de', 'webde'],
    ['user@t-online.de', 'tonline'],
    ['user@magenta.de', 'tonline'],
    ['user@posteo.net', 'posteo'],
    ['user@yahoo.de', 'yahoo'],
    ['user@ymail.com', 'yahoo'],
  ])('detects %s as %s', (email, expectedId) => {
    expect(detectProviderFromEmail(email)?.id).toBe(expectedId);
  });

  it('supports subdomains of known providers', () => {
    expect(detectProviderFromEmail('team@mail.gmx.de')?.id).toBe('gmx');
    expect(detectProviderFromEmail('ops@sub.posteo.de')?.id).toBe('posteo');
  });

  it('returns null for unknown domains or malformed addresses', () => {
    expect(detectProviderFromEmail('user@eigene-firma.de')).toBeNull();
    expect(detectProviderFromEmail('kein-at-zeichen')).toBeNull();
    expect(detectProviderFromEmail('a@b@gmail.com')).toBeNull();
    expect(detectProviderFromEmail('user@localhost')).toBeNull();
    expect(detectProviderFromEmail('')).toBeNull();
  });
});
