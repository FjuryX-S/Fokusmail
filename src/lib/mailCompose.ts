/**
 * Reine Helfer für das Verfassen, Antworten und Weiterleiten von E-Mails:
 * Antwort-Entwürfe (`reply`/`replyAll`/`forward`), CC-Berechnung, Anhang-Dateinamen-Sanitisierung
 * und Größenformatierung (Limits: 10 Anhänge, 10 MB/Datei, 15 MB gesamt).
 */
import {formatFullDateTime} from './format';
import {parseRecipientList} from './mailFeatures';
import {buildReplyThreadingHeaders} from './mailStandards';
import type {MailAccount, MailMessage} from '../types/mail';

export const MAX_OUTGOING_ATTACHMENTS = 10;
export const MAX_SINGLE_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_TOTAL_ATTACHMENT_BYTES = 15 * 1024 * 1024;

export interface OutgoingAttachmentItem {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  contentBase64: string;
}

export interface ContactSuggestion {
  email: string;
  name: string;
  count: number;
  lastAt: number;
}

export type ReplyMode = 'reply' | 'replyAll' | 'forward';

export interface ReplyDraftFields {
  accountId: string;
  to: string;
  cc: string;
  subject: string;
  body: string;
  inReplyTo?: string;
  references?: string[];
}

/** Formats raw byte count into a compact German size label. */
export function formatBytesLabel(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10_240 ? 1 : 0).replace('.', ',')} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

/** Strips path separators, quotes, and control characters from attachment filenames. */
export function sanitizeAttachmentFilename(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? 'anhang';
  const cleaned = base
    .replace(/[\r\n\0-\x1f\x7f"<>|:*?]/g, '_')
    .trim();
  if (!cleaned) return 'anhang';
  return cleaned.length > 140 ? cleaned.slice(0, 140) : cleaned;
}

function collectAddressTokens(raw: string | undefined): string[] {
  if (!raw) return [];
  const parts = raw.split(/[;,]+/);
  const out: string[] = [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const angle = /<([^<>]+)>/.exec(trimmed);
    const email = (angle ? angle[1] : trimmed).trim();
    if (email && email.includes('@')) {
      const check = parseRecipientList(email);
      if (check.valid && check.addresses.length > 0) {
        out.push(...check.addresses);
      }
    }
  }
  return out;
}

/** Computes the CC list for "Allen antworten", excluding self and the original sender. */
export function computeReplyAllCc(
  message: Pick<MailMessage, 'fromEmail' | 'toEmail' | 'cc'>,
  accountEmail: string
): string[] {
  const selfLower = accountEmail.trim().toLowerCase();
  const senderLower = message.fromEmail.trim().toLowerCase();
  const seen = new Set<string>();
  const ccList: string[] = [];

  for (const addr of [
    ...collectAddressTokens(message.toEmail),
    ...collectAddressTokens(message.cc),
  ]) {
    const lower = addr.toLowerCase();
    if (!lower || lower === selfLower || lower === senderLower || seen.has(lower)) {
      continue;
    }
    seen.add(lower);
    ccList.push(addr);
  }
  return ccList;
}

/** Returns true when a message has additional recipients beyond self & sender. */
export function hasReplyAllRecipients(
  message: Pick<MailMessage, 'fromEmail' | 'toEmail' | 'cc'>,
  accountEmail: string
): boolean {
  return computeReplyAllCc(message, accountEmail).length > 0;
}

/** Builds clean prefilled compose fields for Reply, Reply All, or Forward. */
export function buildReplyComposeDraft(
  message: MailMessage,
  account: Pick<MailAccount, 'id' | 'email'> | undefined,
  mode: ReplyMode
): ReplyDraftFields {
  const accountId = account?.id || message.accountId;
  const selfEmail = account?.email || '';
  const quoted = message.body
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');

  if (mode === 'forward') {
    const cleanSubj = /^(fwd|wg):/i.test(message.subject.trim())
      ? message.subject.trim()
      : `Fwd: ${message.subject.trim()}`;
    return {
      accountId,
      to: '',
      cc: '',
      subject: cleanSubj,
      body: `\n\n---------- Weitergeleitete Nachricht ----------\nVon: ${message.fromName} <${message.fromEmail}>\nDatum: ${formatFullDateTime(message.receivedAt)}\nBetreff: ${message.subject}\n\n${message.body}`,
    };
  }

  const cleanSubj = /^(re|aw):/i.test(message.subject.trim())
    ? message.subject.trim()
    : `Re: ${message.subject.trim()}`;
  const cc = mode === 'replyAll' ? computeReplyAllCc(message, selfEmail).join(', ') : '';
  const threading = buildReplyThreadingHeaders(message);

  return {
    accountId,
    to: message.fromEmail,
    cc,
    subject: cleanSubj,
    body: `\n\nAm ${formatFullDateTime(message.receivedAt)} schrieb ${message.fromName}:\n${quoted}`,
    inReplyTo: threading.inReplyTo,
    references: threading.references,
  };
}

const SKIP_CONTACT_RE = /^(no-?reply|noreply|do-?not-?reply|mailer-daemon|postmaster|bounce)@/i;

/** Builds a deduplicated, recency- & frequency-ranked contact list from local messages. */
export function extractContacts(
  messages: MailMessage[],
  accounts: Pick<MailAccount, 'email'>[]
): ContactSuggestion[] {
  const ownEmails = new Set(accounts.map((a) => a.email.trim().toLowerCase()).filter(Boolean));
  const map = new Map<string, ContactSuggestion>();

  const upsert = (rawEmail: string, rawName: string, ts: number, isSentTarget: boolean) => {
    const email = rawEmail.trim().toLowerCase();
    if (!email || !email.includes('@') || ownEmails.has(email)) return;
    if (!isSentTarget && SKIP_CONTACT_RE.test(email)) return;
    const cleanName = rawName.trim();
    const existing = map.get(email);
    if (existing) {
      existing.count += 1;
      if (ts > existing.lastAt) existing.lastAt = ts;
      if ((!existing.name || existing.name === email.split('@')[0]) && cleanName && cleanName !== email) {
        existing.name = cleanName;
      }
    } else {
      map.set(email, {
        email,
        name: cleanName && cleanName !== email ? cleanName : email.split('@')[0],
        count: 1,
        lastAt: ts,
      });
    }
  };

  for (const m of messages) {
    const ts = Date.parse(m.receivedAt) || 0;
    const isSent = m.folder === 'sent';
    if (!isSent) {
      upsert(m.fromEmail, m.fromName, ts, false);
    }
    for (const addr of collectAddressTokens(m.toEmail)) {
      upsert(addr, '', ts, isSent);
    }
    for (const addr of collectAddressTokens(m.cc)) {
      upsert(addr, '', ts, isSent);
    }
  }

  return [...map.values()].sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return b.lastAt - a.lastAt;
  });
}

/** Filters contacts matching the active recipient token (after the last comma/semicolon). */
export function filterContactSuggestions(
  contacts: ContactSuggestion[],
  rawInput: string,
  limit = 6
): ContactSuggestion[] {
  const parts = rawInput.split(/[;,]/);
  const currentToken = (parts[parts.length - 1] ?? '').trim().toLowerCase();
  if (!currentToken) return [];

  const alreadyEntered = new Set(
    parts
      .slice(0, -1)
      .map((p) => p.trim().toLowerCase())
      .filter(Boolean)
  );

  const out: ContactSuggestion[] = [];
  for (const c of contacts) {
    if (alreadyEntered.has(c.email)) continue;
    if (c.email === currentToken) continue;
    if (c.email.includes(currentToken) || c.name.toLowerCase().includes(currentToken)) {
      out.push(c);
      if (out.length >= limit) break;
    }
  }
  return out;
}

/** Replaces the last recipient token in a comma-separated input with the chosen email. */
export function applyContactSuggestion(rawInput: string, email: string): string {
  const idx = Math.max(rawInput.lastIndexOf(','), rawInput.lastIndexOf(';'));
  if (idx === -1) return email;
  const prefix = rawInput.slice(0, idx + 1).trimEnd();
  return `${prefix} ${email}`;
}

/** Checks outgoing attachment count and byte limits (returns German error text or null). */
export function validateOutgoingAttachmentLimits(
  existing: Pick<OutgoingAttachmentItem, 'sizeBytes'>[],
  addedSizeBytes: number
): string | null {
  if (existing.length + 1 > MAX_OUTGOING_ATTACHMENTS) {
    return `Maximal ${MAX_OUTGOING_ATTACHMENTS} Anhänge pro Nachricht erlaubt.`;
  }
  if (addedSizeBytes > MAX_SINGLE_ATTACHMENT_BYTES) {
    return `Einzelne Dateien dürfen höchstens ${formatBytesLabel(MAX_SINGLE_ATTACHMENT_BYTES)} groß sein.`;
  }
  const total = existing.reduce((sum, a) => sum + a.sizeBytes, 0) + addedSizeBytes;
  if (total > MAX_TOTAL_ATTACHMENT_BYTES) {
    return `Gesamtgröße aller Anhänge darf höchstens ${formatBytesLabel(MAX_TOTAL_ATTACHMENT_BYTES)} betragen.`;
  }
  return null;
}
