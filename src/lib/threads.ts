/**
 * Konversations-Gruppierung: normalisiert Betreffs und bündelt zusammengehörige Nachrichten
 * über `Message-ID`, `In-Reply-To`, `References` oder bereinigten Betreff zu Threads.
 */
import type {MailMessage} from '../types/mail';
import {normalizeMessageId} from './mailStandards';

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
 * related emails can also be grouped when server threading headers are missing.
 */
export function normalizeThreadSubject(rawSubject: string): string {
  let s = rawSubject.trim();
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

/** Computes a fallback subject-based conversation key, or null for generic subjects. */
export function getThreadKey(message: Pick<MailMessage, 'accountId' | 'subject'>): string | null {
  const norm = normalizeThreadSubject(message.subject);
  if (norm.length < 4 || GENERIC_SUBJECTS.has(norm)) return null;
  return `${message.accountId}::${norm}`;
}

function collectMessageTokens(message: MailMessage): string[] {
  const tokens: string[] = [];
  const add = (raw?: string | null) => {
    const norm = normalizeMessageId(raw);
    if (norm) tokens.push(`${message.accountId}::mid::${norm.toLowerCase()}`);
  };
  add(message.messageId);
  add(message.inReplyTo);
  if (Array.isArray(message.references)) {
    for (const ref of message.references) add(ref);
  }
  return tokens;
}

/**
 * Computes Union-Find component IDs across messages belonging to the same account.
 * Links by RFC 5322 `Message-ID` / `In-Reply-To` / `References` first, then falls
 * back to normalized non-generic subjects so older/headerless emails stay grouped too.
 */
function buildThreadClusters(messages: MailMessage[]): Map<string, string> {
  const parent = new Map<string, string>();

  const find = (x: string): string => {
    let cur = x;
    while (parent.get(cur) !== cur) {
      const next = parent.get(cur)!;
      parent.set(cur, parent.get(next)!);
      cur = next;
    }
    return cur;
  };

  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };

  const tokenOwner = new Map<string, string>();

  for (const msg of messages) {
    const node = msg.id;
    if (!parent.has(node)) parent.set(node, node);

    const midTokens = collectMessageTokens(msg);
    for (const token of midTokens) {
      const existing = tokenOwner.get(token);
      if (existing) {
        union(existing, node);
      } else {
        tokenOwner.set(token, node);
      }
    }

    const subjKey = getThreadKey(msg);
    if (subjKey) {
      const existing = tokenOwner.get(subjKey);
      if (existing) {
        union(existing, node);
      } else {
        tokenOwner.set(subjKey, node);
      }
    }
  }

  const rootById = new Map<string, string>();
  for (const msg of messages) {
    rootById.set(msg.id, find(msg.id));
  }
  return rootById;
}

/**
 * Groups visible messages into conversations using RFC 5322 threading headers
 * (`Message-ID`, `In-Reply-To`, `References`) with normalized subject fallback,
 * preserving the original list sort order.
 */
export function groupMessagesIntoThreads(messages: MailMessage[]): MailThreadGroup[] {
  const clusterById = buildThreadClusters(messages);
  const groups: MailThreadGroup[] = [];
  const byCluster = new Map<string, MailThreadGroup>();

  for (const msg of messages) {
    const root = clusterById.get(msg.id) ?? msg.id;
    const existing = byCluster.get(root);
    if (!existing) {
      const group: MailThreadGroup = {
        key: getThreadKey(msg) ?? `thread::${root}`,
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
      byCluster.set(root, group);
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
    } else {
      const hasAnyKey = getThreadKey(g.latest);
      if (!hasAnyKey) {
        g.key = `solo::${g.latest.id}`;
      }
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
  const candidates = allMessages.filter(
    (m) => m.accountId === target.accountId && m.folder !== 'trash' && m.folder !== 'spam'
  );
  if (!candidates.some((m) => m.id === target.id)) {
    candidates.push(target);
  }
  const clusterById = buildThreadClusters(candidates);
  const targetRoot = clusterById.get(target.id);
  if (!targetRoot) return [];

  const related = candidates.filter(
    (m) => m.id !== target.id && clusterById.get(m.id) === targetRoot
  );
  related.sort((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt));
  return related;
}
