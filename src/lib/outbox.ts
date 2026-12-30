/**
 * Offline-Ausgangskorb und geplantes Senden inkl. Erkennung temporärer Netzwerk-/Serverfehler.
 */
import type {OutgoingAttachmentItem} from './mailCompose';

export type OutboxItemStatus = 'queued' | 'scheduled' | 'sending' | 'failed' | 'uncertain';

export interface OutboxItem {
  id: string;
  accountId: string;
  fromEmail: string;
  fromName: string;
  to: string;
  cc: string;
  bcc?: string;
  subject: string;
  body: string;
  bodyHtml?: string;
  includeSignature?: boolean;
  inReplyTo?: string;
  references?: string[];
  draftId?: string;
  attachments?: OutgoingAttachmentItem[];
  createdAt: string;
  /** ISO timestamp when a scheduled message becomes due. */
  scheduledFor?: string;
  status: OutboxItemStatus;
  attempts: number;
  lastError?: string;
}

const MAX_AUTO_RETRIES = 3;

/** Returns outbox items that are ready to send right now (queued or due scheduled messages). */
/** Marks sends interrupted by an app restart as uncertain; they may already have reached the server. */
export function recoverInterruptedOutboxItems(items: OutboxItem[]): OutboxItem[] {
  return items.map((item) =>
    item.status === 'sending'
      ? {...item, status: 'uncertain', lastError: 'DELIVERY_UNKNOWN'}
      : item
  );
}

export function getDueOutboxItems(items: OutboxItem[], nowMs = Date.now()): OutboxItem[] {
  return items.filter((item) => {
    if (item.status === 'sending' || item.status === 'uncertain') return false;
    if (item.status === 'scheduled') {
      if (!item.scheduledFor) return false;
      const dueAt = Date.parse(item.scheduledFor);
      return Number.isFinite(dueAt) && dueAt <= nowMs;
    }
    if (item.status === 'queued') return true;
    if (item.status === 'failed' && item.attempts < MAX_AUTO_RETRIES) return true;
    return false;
  });
}

/** Creates a new offline/scheduled outbox item cleanly. */
export function createOutboxItem(
  input: Omit<OutboxItem, 'id' | 'createdAt' | 'status' | 'attempts' | 'lastError'>,
  options?: {scheduledFor?: string; initialError?: string}
): OutboxItem {
  const isScheduled = Boolean(options?.scheduledFor && Date.parse(options.scheduledFor) > Date.now());
  return {
    ...input,
    id: `outbox-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
    scheduledFor: isScheduled ? options?.scheduledFor : undefined,
    status: isScheduled ? 'scheduled' : 'queued',
    attempts: options?.initialError ? 1 : 0,
    lastError: options?.initialError,
  };
}

/** Returns true when an error message likely represents a transient offline/network failure. */
export function isTransientSendError(status: string, message?: string): boolean {
  if (status === 'offline_no_server') return true;
  if (status === 'auth_failed') return false;
  const lower = (message || '').toLowerCase();
  return /offline|network|netzwerk|timeout|zeitüberschreitung|verbindung|unreachable|fetch/.test(
    lower
  );
}
