/**
 * Komfortfunktionen für den Mail-Alltag: Signaturen, Abwesenheitsnotiz (inkl. Schleifenschutz),
 * Warnung bei vergessenen Anhängen, Standard-Vorlagen, Sende-Verzögerungen und Empfänger-Parsing.
 */
import {validateEmailAddress} from './security';
import type {MailAccount, MailMessage, MailTemplate, VacationSettings} from '../types/mail';

export const UNDO_SEND_DELAY_OPTIONS = [0, 5, 10, 20] as const;

export const DEFAULT_MAIL_TEMPLATES: MailTemplate[] = [
  {
    id: 'tpl-ack',
    title: 'Eingangsbestätigung',
    body: 'vielen Dank für deine Nachricht. Ich habe sie erhalten und melde mich zeitnah zurück.',
  },
  {
    id: 'tpl-callback',
    title: 'Kurze Rückfrage',
    body: 'vielen Dank für die Info. Kannst du mir dazu noch kurz die genauen Details oder einen passenden Termin nennen?',
  },
  {
    id: 'tpl-meeting',
    title: 'Terminvorschlag',
    body: 'gerne können wir das kurz besprechen. Passen dir diese Woche Dienstag oder Donnerstag ab 10:00 Uhr?',
  },
];

export const DEFAULT_VACATION_SETTINGS: VacationSettings = {
  enabled: false,
  startDate: '',
  endDate: '',
  subject: 'Abwesenheitsnotiz',
  body: 'Vielen Dank für Ihre Nachricht. Ich bin derzeit nicht erreichbar und beantworte Ihre E-Mail nach meiner Rückkehr.',
  onlyKnownContacts: false,
  repliedSenders: [],
};

/**
 * Appends an account signature using standard RFC `-- ` delimiter without
 * duplicating the signature if the user already typed it at the bottom.
 */
export function appendSignature(
  body: string,
  signature: string,
  includeSignature = true
): string {
  const cleanBody = body.trimEnd();
  const cleanSig = signature.trim();
  if (!includeSignature || !cleanSig) return cleanBody;
  if (cleanBody.endsWith(cleanSig)) return cleanBody;
  const sep = cleanSig.startsWith('--') ? '\n\n' : '\n\n-- \n';
  return cleanBody ? `${cleanBody}${sep}${cleanSig}` : `-- \n${cleanSig}`;
}

/** Formats a Date as local YYYY-MM-DD for inclusive vacation range comparison. */
function toLocalDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Checks whether an account's vacation auto-responder is active at `now`. */
export function isVacationActive(
  vacation: VacationSettings | undefined,
  now = new Date()
): boolean {
  if (!vacation || !vacation.enabled) return false;
  if (!vacation.body.trim()) return false;
  const today = toLocalDateKey(now);
  if (vacation.startDate && /^\d{4}-\d{2}-\d{2}$/.test(vacation.startDate)) {
    if (today < vacation.startDate) return false;
  }
  if (vacation.endDate && /^\d{4}-\d{2}-\d{2}$/.test(vacation.endDate)) {
    if (today > vacation.endDate) return false;
  }
  return true;
}

const AUTOMATED_SENDER_PATTERNS =
  /^(no-?reply|noreply|do-?not-?reply|mailer-daemon|postmaster|bounce|notifications?|auto-?reply|news(letter)?|updates?|info)@|\b(noreply|no-reply|donotreply|bounce)\b/i;

/**
 * Determines whether a newly arrived inbox message should receive an automatic
 * vacation reply. Strictly avoids loops, newsletters, automated senders, and
 * duplicate replies to the same sender during an active absence.
 */
export function shouldSendVacationReply(
  message: MailMessage,
  account: Pick<MailAccount, 'email' | 'vacation'>,
  knownSenderEmails: ReadonlySet<string>,
  now = new Date()
): boolean {
  const vacation = account.vacation;
  if (!vacation || !isVacationActive(vacation, now)) return false;
  if (message.folder !== 'inbox' || message.isRead) return false;
  if (message.hasUnsubscribeHeader) return false;

  const sender = message.fromEmail.trim().toLowerCase();
  const self = account.email.trim().toLowerCase();
  if (!sender || !sender.includes('@')) return false;
  if (sender === self) return false;
  if (AUTOMATED_SENDER_PATTERNS.test(sender)) return false;

  const subjectLower = message.subject.toLowerCase();
  if (
    subjectLower.includes('abwesenheitsnotiz') ||
    subjectLower.includes('automatische antwort') ||
    subjectLower.includes('out of office') ||
    subjectLower.includes('auto-reply') ||
    subjectLower.includes('automatic reply')
  ) {
    return false;
  }

  if (vacation.onlyKnownContacts && !knownSenderEmails.has(sender)) {
    return false;
  }

  const alreadyReplied = new Set(
    (vacation.repliedSenders ?? []).map((s) => s.trim().toLowerCase())
  );
  if (alreadyReplied.has(sender)) return false;

  return true;
}

/** Builds the RFC-safe subject and body for an outgoing vacation auto-reply. */
export function buildVacationReply(
  message: MailMessage,
  account: Pick<MailAccount, 'signature' | 'vacation'>
): {toEmail: string; subject: string; body: string} {
  const vacation = account.vacation ?? DEFAULT_VACATION_SETTINGS;
  const prefix = vacation.subject.trim() || 'Abwesenheitsnotiz';
  const origSubject = message.subject.trim();
  const subject = origSubject ? `${prefix}: ${origSubject}` : prefix;
  return {
    toEmail: message.fromEmail.trim(),
    subject,
    body: appendSignature(vacation.body, account.signature, true),
  };
}

const ATTACHMENT_MENTION_PATTERNS: Array<{regex: RegExp; phrase: string}> = [
  {regex: /\bim anhang\b/i, phrase: 'im Anhang'},
  {regex: /\bsiehe anhang\b/i, phrase: 'siehe Anhang'},
  {regex: /\bangehängt\b/i, phrase: 'angehängt'},
  {regex: /\bangehaengt\b/i, phrase: 'angehängt'},
  {regex: /\banbei\b/i, phrase: 'anbei'},
  {regex: /\bbeigefügt\b/i, phrase: 'beigefügt'},
  {regex: /\battached\b/i, phrase: 'attached'},
  {regex: /\bsee attachment\b/i, phrase: 'see attachment'},
];

/**
 * Checks whether an outgoing draft mentions an attachment while none is attached.
 * Returns the matched phrase for a gentle reminder, or null if nothing matched.
 */
export function detectMissingAttachmentMention(subject: string, body: string): string | null {
  // Ignore quoted lines starting with '>' so replying to someone else's text doesn't false-trigger
  const unquotedBody = body
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('>'))
    .join('\n');
  const combined = `${subject}\n${unquotedBody}`;
  for (const item of ATTACHMENT_MENTION_PATTERNS) {
    if (item.regex.test(combined)) return item.phrase;
  }
  return null;
}

/**
 * Parses and validates comma- or semicolon-separated recipient lists (used for Cc/Bcc).
 */
export function parseRecipientList(
  raw: string
): {valid: boolean; addresses: string[]; invalidAddress?: string} {
  const trimmed = raw.trim();
  if (!trimmed) return {valid: true, addresses: []};
  const parts = trimmed
    .split(/[;,]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const addresses: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    const check = validateEmailAddress(part);
    if (!check.valid) {
      return {valid: false, addresses: [], invalidAddress: part};
    }
    const lower = check.value.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      addresses.push(check.value);
    }
  }
  return {valid: true, addresses};
}
