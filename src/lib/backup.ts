import type {MailMessage} from '../types/mail';
import type {OutboxItem, OutboxItemStatus} from './outbox';

export interface BackupHtmlBody {
  id: string;
  html: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Loads every separately encrypted HTML body so an exported backup is self-contained. */
export async function collectBackupHtmlBodies(
  messages: MailMessage[],
  loadHtml: (messageId: string) => Promise<string | null>
): Promise<BackupHtmlBody[]> {
  const withHtml = messages.filter((message) => message.hasHtmlBody || typeof message.bodyHtml === 'string');
  const bodies = await Promise.all(withHtml.map(async (message) => {
    const html = await loadHtml(message.id) ?? message.bodyHtml;
    if (typeof html !== 'string' || html.length === 0) {
      throw new Error('Backup konnte nicht alle gespeicherten HTML-Nachrichten laden. Bitte öffne die betroffenen Nachrichten erneut und versuche es noch einmal.');
    }
    return {id: message.id, html};
  }));
  return bodies;
}

/** Validates the optional HTML-body section while remaining compatible with older backups. */
export function normalizeBackupHtmlBodies(value: unknown): BackupHtmlBody[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('Ungültige HTML-Daten im Backup.');
  const seenIds = new Set<string>();
  return value.map((entry) => {
    if (!isRecord(entry) || typeof entry.id !== 'string' || entry.id.length === 0 || typeof entry.html !== 'string') {
      throw new Error('Ungültiger HTML-Eintrag im Backup.');
    }
    if (seenIds.has(entry.id)) throw new Error('Doppelter HTML-Eintrag im Backup.');
    seenIds.add(entry.id);
    return {id: entry.id, html: entry.html};
  });
}

const OUTBOX_STATUSES = new Set<OutboxItemStatus>(['queued', 'scheduled', 'sending', 'failed', 'uncertain']);
const REQUIRED_OUTBOX_STRINGS = ['id', 'accountId', 'fromEmail', 'fromName', 'to', 'cc', 'subject', 'body', 'createdAt'] as const;

/**
 * Validates restored outbox items. A backup captured during an in-flight SMTP send
 * cannot prove whether the server accepted the message, so restore it as uncertain.
 */
export function normalizeBackupOutbox(value: unknown): OutboxItem[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error('Ungültiger Postausgang im Backup.');
  return value.map((entry) => {
    if (
      !isRecord(entry) ||
      !REQUIRED_OUTBOX_STRINGS.every((field) => typeof entry[field] === 'string') ||
      typeof entry.status !== 'string' ||
      !OUTBOX_STATUSES.has(entry.status as OutboxItemStatus) ||
      !Number.isInteger(entry.attempts) ||
      (entry.attempts as number) < 0 ||
      (entry.attachments !== undefined && !Array.isArray(entry.attachments)) ||
      (entry.scheduledFor !== undefined && typeof entry.scheduledFor !== 'string') ||
      (entry.lastError !== undefined && typeof entry.lastError !== 'string')
    ) {
      throw new Error('Ungültiger Eintrag im Postausgang des Backups.');
    }
    if (entry.status === 'sending') {
      return {
        ...(entry as unknown as OutboxItem),
        status: 'uncertain',
        lastError: 'Backup während eines laufenden Versands wiederhergestellt. Bitte Zustellung prüfen, bevor du erneut sendest.',
      };
    }
    return entry as unknown as OutboxItem;
  });
}
