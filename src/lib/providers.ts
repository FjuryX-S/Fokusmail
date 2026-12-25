/**
 * Vordefinierte TLS-IMAP/SMTP-Profile gängiger Mail-Anbieter (Gmail, Outlook, iCloud, GMX,
 * WEB.DE, Yahoo, T-Online, Posteo, Custom) inkl. automatischer Erkennung anhand der E-Mail-Domain.
 */
import {ProviderId, ProviderProfile} from '../types/mail';

export const PROVIDER_PROFILES: ProviderProfile[] = [
  {
    id: 'gmail',
    name: 'Google / Gmail',
    shortName: 'Gmail',
    domains: ['gmail.com', 'googlemail.com'],
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    encryption: 'SSL/TLS',
    authHint: 'App-Passwort bei aktiver 2-Faktor-Authentifizierung (OAuth 2.0 erfordert Client-ID)',
    accentHex: '#C84B31',
  },
  {
    id: 'outlook',
    name: 'Microsoft Outlook / Exchange',
    shortName: 'Outlook',
    domains: ['outlook.de', 'outlook.com', 'hotmail.de', 'hotmail.com', 'live.de', 'live.com', 'msn.com'],
    imapHost: 'outlook.office365.com',
    imapPort: 993,
    smtpHost: 'smtp.office365.com',
    smtpPort: 587,
    encryption: 'STARTTLS',
    authHint: 'Microsoft hat Passwort-IMAP deaktiviert – erfordert OAuth 2.0 (Modern Auth)',
    accentHex: '#0F62FE',
  },
  {
    id: 'icloud',
    name: 'Apple iCloud Mail',
    shortName: 'iCloud',
    domains: ['icloud.com', 'me.com', 'mac.com'],
    imapHost: 'imap.mail.me.com',
    imapPort: 993,
    smtpHost: 'smtp.mail.me.com',
    smtpPort: 587,
    encryption: 'STARTTLS',
    authHint: 'App-spezifisches Passwort aus den Apple-ID-Einstellungen',
    accentHex: '#3B6E8C',
  },
  {
    id: 'gmx',
    name: 'GMX Mail',
    shortName: 'GMX',
    domains: ['gmx.de', 'gmx.net', 'gmx.at', 'gmx.ch'],
    imapHost: 'imap.gmx.net',
    imapPort: 993,
    smtpHost: 'mail.gmx.net',
    smtpPort: 465,
    encryption: 'SSL/TLS',
    authHint: 'IMAP/POP3 im GMX-Postfach unter Einstellungen aktivieren',
    accentHex: '#1C449C',
  },
  {
    id: 'webde',
    name: 'WEB.DE Freemail',
    shortName: 'WEB.DE',
    domains: ['web.de'],
    imapHost: 'imap.web.de',
    imapPort: 993,
    smtpHost: 'smtp.web.de',
    smtpPort: 587,
    encryption: 'STARTTLS',
    authHint: 'IMAP-Abruf in den WEB.DE-Sicherheitseinstellungen freigeben',
    accentHex: '#C28B00',
  },
  {
    id: 'tonline',
    name: 'Telekom / T-Online',
    shortName: 'T-Online',
    domains: ['t-online.de', 'magenta.de'],
    imapHost: 'secureimap.t-online.de',
    imapPort: 993,
    smtpHost: 'securesmtp.t-online.de',
    smtpPort: 465,
    encryption: 'SSL/TLS',
    authHint: 'Separates E-Mail-Passwort aus dem Telekom Kundencenter',
    accentHex: '#B81C71',
  },
  {
    id: 'posteo',
    name: 'Posteo',
    shortName: 'Posteo',
    domains: ['posteo.de', 'posteo.net', 'posteo.at'],
    imapHost: 'posteo.de',
    imapPort: 993,
    smtpHost: 'posteo.de',
    smtpPort: 465,
    encryption: 'SSL/TLS',
    authHint: 'Standard-Passwort oder App-Passwort bei aktiver 2FA',
    accentHex: '#2E7D5A',
  },
  {
    id: 'yahoo',
    name: 'Yahoo Mail',
    shortName: 'Yahoo',
    domains: ['yahoo.de', 'yahoo.com', 'ymail.com'],
    imapHost: 'imap.mail.yahoo.com',
    imapPort: 993,
    smtpHost: 'smtp.mail.yahoo.com',
    smtpPort: 465,
    encryption: 'SSL/TLS',
    authHint: 'Einmaliges App-Passwort im Yahoo-Kontoschutz erstellen',
    accentHex: '#5F3DC4',
  },
  {
    id: 'custom',
    name: 'IMAP / SMTP (Eigener Server)',
    shortName: 'IMAP',
    domains: [],
    imapHost: '',
    imapPort: 993,
    smtpHost: '',
    smtpPort: 587,
    encryption: 'STARTTLS',
    authHint: 'Manuelle Serverdaten für Firmenkonten, Mailbox.org, Strato, IONOS u.a.',
    accentHex: '#475569',
  },
];

export function getProviderById(id: ProviderId): ProviderProfile {
  return PROVIDER_PROFILES.find((p) => p.id === id) || PROVIDER_PROFILES[PROVIDER_PROFILES.length - 1];
}

export function detectProviderFromEmail(email: string): ProviderProfile | null {
  const parts = email.trim().toLowerCase().split('@');
  if (parts.length !== 2 || !parts[1].includes('.')) return null;
  const domain = parts[1];
  return (
    PROVIDER_PROFILES.find((p) => p.domains.some((d) => domain === d || domain.endsWith(`.${d}`))) ||
    null
  );
}
