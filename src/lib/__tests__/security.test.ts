import {describe, expect, it} from 'vitest';
import {
  areAllAddressesPublic,
  hasControlChars,
  isBlockedIPv4Address,
  isBlockedIPv6Address,
  stripControlChars,
  validateEmailAddress,
  validateImapPassword,
  validateImapUsername,
  validateMailHost,
  validateSecurePort,
} from '../security';

describe('stripControlChars', () => {
  it.each([
    ['plain', 'plain'],
    ['  trimmed  ', 'trimmed'],
    ['a\r\nb', 'ab'],
    ['a\0b', 'ab'],
    ['a\x01\x1f\x7fb', 'ab'],
    ['', ''],
  ])('bereinigt %j zu %j', (input, expected) => {
    expect(stripControlChars(input)).toBe(expected);
  });

  it('verhindert Header-Injection', () => {
    expect(stripControlChars('a@b.de\r\nBcc: x@y.de')).toBe('a@b.deBcc: x@y.de');
  });
});

describe('hasControlChars', () => {
  it.each([
    ['abc', false],
    ['', false],
    ['a\nb', true],
    ['a\rb', true],
    ['a\0b', true],
    ['a\x7fb', true],
    ['Tab\there', true],
  ])('%j -> %s', (input, expected) => {
    expect(hasControlChars(input)).toBe(expected);
  });
});

describe('validateEmailAddress', () => {
  it.each(['max@example.com', 'max.mustermann+tag@mail.example.de', 'a@b.co', "o'brien@example.org"])(
    'akzeptiert %s',
    (mail) => {
      const r = validateEmailAddress(mail);
      expect(r.valid).toBe(true);
      expect(r.value).toBe(mail);
      expect(r.error).toBeUndefined();
    }
  );

  it.each([
    '',
    '   ',
    'kein-at.de',
    '@example.com',
    'max@',
    'max@example',
    'max@@example.com',
    'max@-example.com',
    'max@example..com',
    'ma x@example.com',
  ])('lehnt %j ab', (mail) => {
    const r = validateEmailAddress(mail);
    expect(r.valid).toBe(false);
    expect(r.error).toBeTruthy();
  });

  it('lehnt zu lange Adressen ab', () => {
    expect(validateEmailAddress(`${'a'.repeat(250)}@example.com`).valid).toBe(false);
    expect(validateEmailAddress(`${'a'.repeat(65)}@example.com`).valid).toBe(false);
  });

  it('entfernt Steuerzeichen und trimmt', () => {
    const r = validateEmailAddress('  max@example.com\r\n');
    expect(r.valid).toBe(true);
    expect(r.value).toBe('max@example.com');
  });
});

describe('areAllAddressesPublic', () => {
  it('akzeptiert ausschließlich öffentliche IPv4- und IPv6-Antworten', () => {
    expect(areAllAddressesPublic(['8.8.8.8', '2001:4860:4860::8888'])).toBe(true);
  });

  it.each([
    ['8.8.8.8', '127.0.0.1'],
    ['1.1.1.1', '::1'],
    ['2001:4860:4860::8888', 'fe80::1'],
    ['8.8.8.8', 'not-an-ip'],
  ])('lehnt gemischte oder ungültige DNS-Antworten ab: %j', (...addresses) => {
    expect(areAllAddressesPublic(addresses)).toBe(false);
  });

  it('lehnt leere DNS-Antworten ab', () => {
    expect(areAllAddressesPublic([])).toBe(false);
  });
});

describe('isBlockedIPv4Address', () => {
  it.each([
    '0.0.0.1', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.10.20',
    '172.16.0.1', '172.31.255.254', '192.0.0.8', '192.0.2.1', '192.88.99.1',
    '192.168.1.1', '198.18.0.1', '198.19.255.254', '198.51.100.10',
    '203.0.113.10', '224.0.0.1', '240.0.0.1', '255.255.255.255',
  ])('blockiert nicht öffentliche IPv4-Adresse %s', (ip) => {
    expect(isBlockedIPv4Address(ip)).toBe(true);
  });

  it.each(['8.8.8.8', '1.1.1.1', '142.250.72.14'])(
    'erlaubt öffentliche IPv4-Adresse %s',
    (ip) => expect(isBlockedIPv4Address(ip)).toBe(false)
  );

  it.each(['127.1', '010.0.0.1', '256.1.1.1', '1.2.3', '1.2.3.4.5', 'not-an-ip'])(
    'blockiert ungültige IPv4-Eingabe %s',
    (ip) => expect(isBlockedIPv4Address(ip)).toBe(true)
  );
});

describe('isBlockedIPv6Address', () => {
  it.each([
    '::', '::1', '0:0:0:0:0:0:0:1', '::ffff:127.0.0.1',
    '0:0:0:0:0:ffff:7f00:1', 'fc00::1', 'fd12:3456::1',
    'fe80::1', 'ff02::1', '64:ff9b::a00:1', '2002:7f00:1::1',
    '2001:db8::1', '100::1', '3fff::1', '2001:20::1',
  ])('blockiert nicht öffentliche IPv6-Adresse %s', (ip) => {
    expect(isBlockedIPv6Address(ip)).toBe(true);
  });

  it.each(['2001:4860:4860::8888', '2606:4700:4700::1111'])(
    'erlaubt öffentliche IPv6-Adresse %s',
    (ip) => expect(isBlockedIPv6Address(ip)).toBe(false)
  );

  it.each(['fe80:::1', '2001:db8::1%eth0', 'not-an-ip'])(
    'blockiert ungültige oder scoped IPv6-Eingabe %s',
    (ip) => expect(isBlockedIPv6Address(ip)).toBe(true)
  );
});

describe('validateMailHost', () => {
  it.each(['imap.gmail.com', 'IMAP.Example.DE', 'smtp.mail.example.co.uk'])('akzeptiert %s', (host) => {
    const r = validateMailHost(host, 'IMAP');
    expect(r.valid).toBe(true);
    expect(r.value).toBe(host.toLowerCase());
  });

  it('verlangt einen Wert', () => {
    const r = validateMailHost('   ', 'IMAP');
    expect(r.valid).toBe(false);
    expect(r.error).toContain('IMAP');
  });

  it.each(['https://imap.example.com', 'imap.example.com/path', 'imap.example.com:993', 'user@imap.example.com'])(
    'lehnt Schema, Pfad, Port oder User in %s ab',
    (host) => {
      const r = validateMailHost(host, 'SMTP');
      expect(r.valid).toBe(false);
      expect(r.error).toContain('Hostnamen');
    }
  );

  it.each([
    'localhost',
    'printer.local',
    'db.internal',
    'metadata.google.internal',
    '127.0.0.1',
    '0.0.0.0',
    '169.254.169.254',
    '10.0.0.5',
    '192.168.1.10',
    '172.16.0.1',
    '172.31.255.255',
    '100.64.0.1',
    '100.127.1.1',
    '8.8.8.8',
  ])('blockiert lokale, private oder IP-Adresse %s', (host) => {
    const r = validateMailHost(host, 'IMAP');
    expect(r.valid).toBe(false);
    expect(r.error).toContain('blockiert');
  });

  it.each(['172.15.0.1', '172.32.0.1', '100.63.0.1', '100.128.0.1'])(
    '%s liegt außerhalb der privaten Bereiche, wird aber als IP abgelehnt',
    (host) => {
      expect(validateMailHost(host, 'IMAP').valid).toBe(false);
    }
  );

  it.each(['nodots', 'exa_mple.com', '-bad.example.com', 'example.c', `${'a'.repeat(64)}.example.com`])(
    'lehnt ungültigen Domain-Namen %s ab',
    (host) => {
      const r = validateMailHost(host, 'IMAP');
      expect(r.valid).toBe(false);
      expect(r.error).toContain('gültigen Domain-Namen');
    }
  );
});

describe('validateSecurePort', () => {
  it.each([993, 465, 587, 1, 65535])('akzeptiert %i', (port) => {
    expect(validateSecurePort(port, 'IMAP').valid).toBe(true);
  });

  it.each([0, -1, 65536, 1.5, NaN, Infinity])('lehnt ungültigen Port %s ab', (port) => {
    const r = validateSecurePort(port, 'SMTP');
    expect(r.valid).toBe(false);
    expect(r.error).toContain('1–65535');
  });

  it.each([25, 110, 143])('lehnt unverschlüsselten Port %i ab', (port) => {
    expect(validateSecurePort(port, 'IMAP').valid).toBe(false);
  });

  it('nennt je Protokoll die passende Alternative', () => {
    expect(validateSecurePort(143, 'IMAP').error).toContain('993');
    expect(validateSecurePort(25, 'SMTP').error).toContain('465');
    expect(validateSecurePort(25, 'SMTP').error).toContain('587');
  });
});

describe('validateImapUsername', () => {
  it('akzeptiert E-Mail oder Benutzername', () => {
    expect(validateImapUsername('max@example.com')).toEqual({valid: true, value: 'max@example.com'});
    expect(validateImapUsername('  max  ')).toEqual({valid: true, value: 'max'});
  });

  it('lehnt leere Eingaben ab', () => {
    expect(validateImapUsername('').valid).toBe(false);
    expect(validateImapUsername(' \r\n ').valid).toBe(false);
  });

  it('lehnt zu lange Namen ab', () => {
    expect(validateImapUsername('a'.repeat(255)).valid).toBe(false);
  });

  it('akzeptiert Namen mit 254 Zeichen', () => {
    expect(validateImapUsername('a'.repeat(254)).valid).toBe(true);
  });
});

describe('validateImapPassword', () => {
  it('akzeptiert normale Passwörter inklusive Sonderzeichen und Leerzeichen', () => {
    expect(validateImapPassword('s3cret!').valid).toBe(true);
    expect(validateImapPassword('mit Leerzeichen äöü').valid).toBe(true);
    expect(validateImapPassword('a'.repeat(256)).valid).toBe(true);
  });

  it('lehnt leere Passwörter ab', () => {
    expect(validateImapPassword('').valid).toBe(false);
  });

  it('lehnt zu lange Passwörter ab', () => {
    const r = validateImapPassword('a'.repeat(257));
    expect(r.valid).toBe(false);
    expect(r.error).toContain('256');
  });

  it('lehnt Steuerzeichen ab', () => {
    expect(validateImapPassword('abc\ndef').valid).toBe(false);
    expect(validateImapPassword('abc\0').valid).toBe(false);
  });
});
