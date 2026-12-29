/**
 * Security & input validation helpers for FokusMail.
 * Prevents header injection, insecure plaintext mail configurations,
 * and internal/loopback server targeting.
 */

const EMAIL_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
const HOSTNAME_REGEX = /^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/;

const INSECURE_PLAINTEXT_PORTS = new Set([25, 110, 143]);

// IPv4 special-purpose ranges that must never be accepted as public mail-server
// destinations. Keep this list aligned with the IANA IPv4 Special-Purpose Address Registry.
const BLOCKED_IPV4_CIDRS: ReadonlyArray<readonly [number, number]> = [
  [0x00000000, 8],  // 0.0.0.0/8 - this network
  [0x0a000000, 8],  // 10.0.0.0/8 - private
  [0x64400000, 10], // 100.64.0.0/10 - shared address space
  [0x7f000000, 8],  // 127.0.0.0/8 - loopback
  [0xa9fe0000, 16], // 169.254.0.0/16 - link-local
  [0xac100000, 12], // 172.16.0.0/12 - private
  [0xc0000000, 24], // 192.0.0.0/24 - IETF protocol assignments
  [0xc0000200, 24], // 192.0.2.0/24 - TEST-NET-1
  [0xc0586300, 24], // 192.88.99.0/24 - deprecated 6to4 relay
  [0xc0a80000, 16], // 192.168.0.0/16 - private
  [0xc6120000, 15], // 198.18.0.0/15 - benchmarking
  [0xc6336400, 24], // 198.51.100.0/24 - TEST-NET-2
  [0xcb007100, 24], // 203.0.113.0/24 - TEST-NET-3
  [0xe0000000, 4],  // 224.0.0.0/4 - multicast
  [0xf0000000, 4],  // 240.0.0.0/4 - reserved
];

/** Returns true for malformed IPv4 input or any non-public/special-purpose IPv4 range. */
export function isBlockedIPv4Address(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4 || parts.some((part) => !/^(?:0|[1-9]\d{0,2})$/.test(part))) {
    return true;
  }
  const octets = parts.map(Number);
  if (octets.some((part) => part < 0 || part > 255)) return true;

  const value = (((octets[0] << 24) >>> 0) + (octets[1] << 16) + (octets[2] << 8) + octets[3]) >>> 0;
  return BLOCKED_IPV4_CIDRS.some(([network, prefix]) => {
    const mask = (0xffffffff << (32 - prefix)) >>> 0;
    return ((value & mask) >>> 0) === ((network & mask) >>> 0);
  });
}


export function stripControlChars(input: string): string {
  // Remove CR, LF, NUL, and non-printable ASCII control characters (prevents header injection)
  return input.replace(/[\r\n\0\x01-\x1f\x7f]/g, '').trim();
}

export function validateEmailAddress(raw: string): {valid: boolean; value: string; error?: string} {
  const cleaned = stripControlChars(raw);
  if (!cleaned || cleaned.length > 254 || !EMAIL_REGEX.test(cleaned)) {
    return {valid: false, value: cleaned, error: 'Bitte gib eine gültige E-Mail-Adresse ein.'};
  }
  return {valid: true, value: cleaned};
}

function isBlockedPrivateHost(host: string): boolean {
  const lower = host.toLowerCase();
  if (
    lower === 'localhost' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === 'metadata.google.internal' ||
    lower === '::1' ||
    lower.startsWith('127.') ||
    lower.startsWith('0.') ||
    lower.startsWith('169.254.') ||
    lower.startsWith('10.') ||
    lower.startsWith('192.168.')
  ) {
    return true;
  }

  // Block RFC1918 172.16.0.0 – 172.31.255.255
  const m172 = /^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(lower);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }

  // Block CGNAT 100.64.0.0/10
  const m100 = /^100\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(lower);
  if (m100) {
    const second = Number(m100[1]);
    if (second >= 64 && second <= 127) return true;
  }

  // Reject raw IPv4 addresses entirely for mail servers (require TLS-verifiable hostname)
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(lower)) {
    return true;
  }

  return false;
}

export function validateMailHost(raw: string, label: string): {valid: boolean; value: string; error?: string} {
  const cleaned = stripControlChars(raw).toLowerCase();
  if (!cleaned) {
    return {valid: false, value: cleaned, error: `Bitte gib einen ${label}-Server an.`};
  }
  if (cleaned.includes('://') || cleaned.includes('/') || cleaned.includes(':') || cleaned.includes('@')) {
    return {
      valid: false,
      value: cleaned,
      error: `${label}-Server darf nur den Hostnamen enthalten (ohne http://, Pfad oder Port).`,
    };
  }
  if (isBlockedPrivateHost(cleaned)) {
    return {
      valid: false,
      value: cleaned,
      error: `Lokale, private oder IP-Adressen sind für ${label} aus Sicherheitsgründen blockiert.`,
    };
  }
  if (!HOSTNAME_REGEX.test(cleaned)) {
    return {
      valid: false,
      value: cleaned,
      error: `Bitte gib einen gültigen Domain-Namen für ${label} ein.`,
    };
  }
  return {valid: true, value: cleaned};
}

export function validateSecurePort(
  port: number,
  protocol: 'IMAP' | 'SMTP'
): {valid: boolean; error?: string} {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return {valid: false, error: `Ungültiger ${protocol}-Port (1–65535).`};
  }
  if (INSECURE_PLAINTEXT_PORTS.has(port)) {
    return {
      valid: false,
      error: `Port ${port} ist unverschlüsselt und wird aus Sicherheitsgründen abgelehnt. Nutze ${
        protocol === 'IMAP' ? '993 (SSL/TLS)' : '465 (SSL/TLS) oder 587 (STARTTLS)'
      }.`,
    };
  }
  return {valid: true};
}

export function hasControlChars(input: string): boolean {
  return /[\r\n\0\x01-\x1f\x7f]/.test(input);
}

export function validateImapUsername(raw: string): {valid: boolean; value: string; error?: string} {
  const cleaned = stripControlChars(raw);
  if (!cleaned) {
    return {valid: false, value: '', error: 'Bitte gib deinen IMAP-Benutzernamen oder deine E-Mail-Adresse ein.'};
  }
  if (cleaned.length > 254 || hasControlChars(raw)) {
    return {valid: false, value: cleaned, error: 'Der Benutzername enthält ungültige Zeichen.'};
  }
  return {valid: true, value: cleaned};
}

export function validateImapPassword(raw: string): {valid: boolean; error?: string} {
  if (!raw || raw.length === 0) {
    return {valid: false, error: 'Bitte gib dein Passwort oder App-Passwort ein.'};
  }
  if (raw.length > 256) {
    return {valid: false, error: 'Das Passwort ist zu lang (max. 256 Zeichen).'};
  }
  if (hasControlChars(raw)) {
    return {valid: false, error: 'Das Passwort enthält unzulässige Steuerzeichen.'};
  }
  return {valid: true};
}
