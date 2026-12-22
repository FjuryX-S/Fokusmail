import type {MailMessage} from '../types/mail';

export interface MailThreadGroup {
  key: string;
  accountId: string;
  subject: string;
  /** Newest message in the group (shown as the list row). */
  latest: MailMessage;
  /** All messages in the group, newest first. */
  messages: MailMessage[];
  /** Older messages in chronological order (for reading view). */
  olderMessages: MailMessage[];
  totalCount: number;
  unreadCount: number;
  hasAttachments: boolean;
  hasStarred: boolean;
}

const REPLY_PREFIX_RE = /^(?:\s*(?:re|aw|antw|antwort|fwd|fw|wg|tr|r)\s*(?:\[\d+\])?\s*:\s*)+/i;
const LEADING_TAG_RE = /^\s*\[[^\[\]]{1,24}\]\s*/;

/**
 * Strips repeated reply/forward prefixes and normalizes whitespace & casing so
 * related emails can be grouped into conversations without server threading headers.
 */
export function normalizeThreadSubject(rawSubject: string): string {
  let s = rawSubject.trim();
  // Repeatedly peel Re:/AW:/Fwd:/[tag] prefixes (bounded loop).
  for (let i = 0; i < 6; i += 1) {
    const prev = s;
    s = s.replace(REPLY_PREFIX_RE, '').trim();
    if (s.startsWith('[') && LEADING_TAG_RE.test(s)) {
      s = s.replace(LEADING_TAG_RE, '').trim();
    }
    if (s === prev) break;
  }
  return s.replace(/\s+/g, ' ').trim().toLowerCase();
}

const GENERIC_SUBJECTS = new Set([
  '',
  '(ohne betreff)',
  'ohne betreff',
  'hallo',
  'hi',
  'test',
  'info',
  'frage',
  'rechnung',
  'newsletter',
  'update',
  'erinnerung',
]);

/** Computes a stable conversation key for a message, or null if it should stay standalone. */
export function getThreadKey(message: Pick<MailMessage, 'accountId' | 'subject'>): string | null {
  const norm = normalizeThreadSubject(message.subject);
  if (norm.length < 4 || GENERIC_SUBJECTS.has(norm)) return null;
  return `${message.accountId}::${norm}`;
}

/**
 * Groups visible messages sharing the same account and normalized subject into
 * conversation threads while preserving the original list sort order.
 */
export function groupMessagesIntoThreads(messages: MailMessage[]): MailThreadGroup[] {
  const groups: MailThreadGroup[] = [];
  const byKey = new Map<string, MailThreadGroup>();

  for (const msg of messages) {
    const key = getThreadKey(msg);
    if (!key) {
      groups.push({
        key: `solo::${msg.id}`,
        accountId: msg.accountId,
        subject: msg.subject,
        latest: msg,
        messages: [msg],
        olderMessages: [],
        totalCount: 1,
        unreadCount: msg.isRead ? 0 : 1,
        hasAttachments: msg.attachments.length > 0,
        hasStarred: msg.isStarred,
      });
      continue;
    }

    const existing = byKey.get(key);
    if (!existing) {
      const group: MailThreadGroup = {
        key,
        accountId: msg.accountId,
        subject: msg.subject,
        latest: msg,
        messages: [msg],
        olderMessages: [],
        totalCount: 1,
        unreadCount: msg.isRead ? 0 : 1,
        hasAttachments: msg.attachments.length > 0,
        hasStarred: msg.isStarred,
      };
      byKey.set(key, group);
      groups.push(group);
    } else {
      existing.messages.push(msg);
      existing.totalCount += 1;
      if (!msg.isRead) existing.unreadCount += 1;
      if (msg.attachments.length > 0) existing.hasAttachments = true;
      if (msg.isStarred) existing.hasStarred = true;
    }
  }

  for (const g of groups) {
    if (g.messages.length > 1) {
      g.messages.sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt));
      g.latest = g.messages[0];
      g.olderMessages = g.messages.slice(1).reverse();
    }
  }

  return groups;
}

/**
 * Returns other messages from the same conversation across ALL folders (e.g.
 * including your own sent replies) sorted chronologically oldest-first.
 */
export function getRelatedThreadMessages(
  target: MailMessage,
  allMessages: MailMessage[]
): MailMessage[] {
  const key = getThreadKey(target);
  if (!key) return [];
  const related = allMessages.filter(
    (m) => m.id !== target.id && m.folder !== 'trash' && m.folder !== 'spam' && getThreadKey(m) === key
  );
  related.sort((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt));
  return related;
}
