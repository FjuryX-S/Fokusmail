import type {MailboxRole, MailFolder, SyncMailbox} from '../types/mail';

/** A mailbox as announced by the server (IMAP LIST). */
export interface ListedMailbox {
  path: string;
  delimiter: string | null;
  attributes: string[];
}

const INBOX_PATH = 'INBOX';

export function isInboxPath(path: string): boolean {
  return path.trim().toUpperCase() === INBOX_PATH;
}

/** The mailbox every account synchronizes by default. */
export function defaultInboxMailbox(): SyncMailbox {
  return {path: INBOX_PATH, name: 'Posteingang', role: 'inbox', target: 'inbox', enabled: true};
}

// ---------------------------------------------------------------------------
// Modified UTF-7 (RFC 3501 §5.1.3): how IMAP servers encode non-ASCII folder names
// ---------------------------------------------------------------------------

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+,';

export function decodeImapUtf7(input: string): string {
  return input.replace(/&([^-]*)-/g, (_m, chunk: string) => {
    if (chunk === '') return '&';
    let bits = 0;
    let bitCount = 0;
    const units: number[] = [];
    for (const ch of chunk) {
      const v = B64.indexOf(ch);
      if (v < 0) return `&${chunk}-`;
      bits = (bits << 6) | v;
      bitCount += 6;
      if (bitCount >= 16) {
        bitCount -= 16;
        units.push((bits >> bitCount) & 0xffff);
        bits &= (1 << bitCount) - 1;
      }
    }
    return String.fromCharCode(...units);
  });
}

// ---------------------------------------------------------------------------
// Role detection
// ---------------------------------------------------------------------------

const ATTRIBUTE_ROLES: Record<string, MailboxRole> = {
  '\\sent': 'sent',
  '\\drafts': 'drafts',
  '\\trash': 'trash',
  '\\junk': 'junk',
  '\\archive': 'archive',
  '\\all': 'archive',
};

const NAME_ROLES: Array<[RegExp, MailboxRole]> = [
  [/^(sent|sent items|sent mail|sent messages|gesendet|gesendete( objekte| elemente| nachrichten| e-mails)?)$/i, 'sent'],
  [/^(drafts?|entw(ü|u|ue)rfe?)$/i, 'drafts'],
  [/^(trash|deleted( items| messages)?|bin|papierkorb|gel(ö|o|oe)scht(e)?( objekte| elemente)?)$/i, 'trash'],
  [/^(junk|junk e-?mail|spam|bulk mail|werbung)$/i, 'junk'],
  [/^(archive|archives|archiv|all mail)$/i, 'archive'],
];

export function lastPathSegment(path: string, delimiter: string | null): string {
  if (!delimiter) return path;
  const parts = path.split(delimiter);
  return parts[parts.length - 1] || path;
}

export function detectMailboxRole(mailbox: ListedMailbox): MailboxRole {
  if (isInboxPath(mailbox.path)) return 'inbox';
  for (const attr of mailbox.attributes) {
    const role = ATTRIBUTE_ROLES[attr.toLowerCase()];
    if (role) return role;
  }
  const readable = decodeImapUtf7(lastPathSegment(mailbox.path, mailbox.delimiter)).trim();
  for (const [pattern, role] of NAME_ROLES) {
    if (pattern.test(readable)) return role;
  }
  return 'other';
}

const ROLE_TARGET: Record<MailboxRole, MailFolder> = {
  inbox: 'inbox',
  sent: 'sent',
  drafts: 'drafts',
  trash: 'trash',
  junk: 'spam',
  archive: 'archive',
  other: 'archive',
};

export function defaultTargetForRole(role: MailboxRole): MailFolder {
  return ROLE_TARGET[role];
}

/** Folders a mailbox can be assigned to in the settings. */
export const ASSIGNABLE_FOLDERS: Array<{id: MailFolder; label: string}> = [
  {id: 'inbox', label: 'Posteingang'},
  {id: 'sent', label: 'Gesendet'},
  {id: 'drafts', label: 'Entwürfe'},
  {id: 'archive', label: 'Archiv'},
  {id: 'spam', label: 'Spam'},
  {id: 'trash', label: 'Papierkorb'},
];

const ROLE_ORDER: MailboxRole[] = ['inbox', 'sent', 'drafts', 'archive', 'junk', 'trash', 'other'];

/** Roles that are switched on right after discovering the folder list. */
const ENABLED_BY_DEFAULT: MailboxRole[] = ['inbox', 'sent', 'drafts'];

/**
 * Builds the settings list from a server listing. Choices the user already made
 * (enabled / target folder) are kept for mailboxes that still exist.
 */
export function buildMailboxSettings(
  listed: ListedMailbox[],
  existing: SyncMailbox[] = []
): SyncMailbox[] {
  const previous = new Map(existing.map((m) => [m.path, m]));
  const seen = new Set<string>();
  const result: SyncMailbox[] = [];

  for (const box of listed) {
    if (!box.path || seen.has(box.path)) continue;
    if (box.attributes.some((a) => /^\\(noselect|nonexistent)$/i.test(a))) continue;
    seen.add(box.path);

    const role = detectMailboxRole(box);
    const old = previous.get(box.path);
    result.push({
      path: box.path,
      name: isInboxPath(box.path) ? 'Posteingang' : decodeImapUtf7(box.path),
      role,
      target: old?.target ?? defaultTargetForRole(role),
      enabled: old ? old.enabled : ENABLED_BY_DEFAULT.includes(role),
    });
  }

  // Never lose the inbox, even if a server hides it from LIST
  if (!result.some((m) => isInboxPath(m.path))) {
    result.unshift(defaultInboxMailbox());
  }

  return result.sort((a, b) => {
    const ra = ROLE_ORDER.indexOf(a.role);
    const rb = ROLE_ORDER.indexOf(b.role);
    return ra !== rb ? ra - rb : a.name.localeCompare(b.name, 'de');
  });
}

/** Mailboxes to synchronize for an account (inbox only when nothing was configured). */
export function getSyncMailboxes(mailboxes: SyncMailbox[] | undefined): SyncMailbox[] {
  if (!mailboxes || mailboxes.length === 0) return [defaultInboxMailbox()];
  const active = mailboxes.filter((m) => m.enabled);
  return active.length > 0 ? active : [defaultInboxMailbox()];
}

// ---------------------------------------------------------------------------
// Message ids: IMAP UIDs are only unique per mailbox
// ---------------------------------------------------------------------------

/** Short, stable key for a mailbox path (djb2 hash). The inbox has no key to keep existing ids valid. */
export function mailboxKey(path: string): string {
  if (isInboxPath(path)) return '';
  let h = 5381;
  for (let i = 0; i < path.length; i += 1) {
    h = ((h << 5) + h + path.charCodeAt(i)) | 0;
  }
  return `m${(h >>> 0).toString(36)}`;
}

export function messageIdPrefix(accountId: string, path: string): string {
  const key = mailboxKey(path);
  return key ? `imap-${accountId}-${key}~` : `imap-${accountId}-`;
}

export function messageIdFor(accountId: string, path: string, uid: string): string {
  return `${messageIdPrefix(accountId, path)}${uid}`;
}

/** True if a message id was created for the given mailbox of the given account. */
export function messageBelongsToMailbox(id: string, accountId: string, path: string): boolean {
  const prefix = messageIdPrefix(accountId, path);
  if (!id.startsWith(prefix)) return false;
  const rest = id.slice(prefix.length);
  // Inbox ids are `imap-<account>-<uid>`; every other mailbox uses a `key~` marker.
  return /^\d+$/.test(rest);
}

// ---------------------------------------------------------------------------
// De-duplication of sent mail
// ---------------------------------------------------------------------------

const SENT_DUPLICATE_WINDOW_MS = 30 * 60_000;

interface SentLike {
  id: string;
  accountId: string;
  folder: string;
  subject: string;
  toEmail: string;
  receivedAt: string;
}

function normalizeSubject(subject: string): string {
  return subject.replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Mails sent from within the app are stored locally (`sent-<time>`) right away. Once the
 * server's Sent folder is synchronized, the same mail arrives again. Returns the id of the local
 * copy that the incoming server copy replaces (same account, subject and recipient, sent within
 * 30 minutes), or undefined.
 */
export function findLocalSentDuplicate(
  existing: SentLike[],
  incoming: Omit<SentLike, 'id' | 'folder'>
): string | undefined {
  const subject = normalizeSubject(incoming.subject);
  const to = incoming.toEmail.trim().toLowerCase();
  const time = Date.parse(incoming.receivedAt);
  if (!Number.isFinite(time)) return undefined;

  return existing.find((m) => {
    if (m.folder !== 'sent' || !m.id.startsWith('sent-') || m.accountId !== incoming.accountId) return false;
    if (normalizeSubject(m.subject) !== subject) return false;
    const localTo = m.toEmail.trim().toLowerCase();
    if (!localTo || !to || !(localTo === to || localTo.includes(to) || to.includes(localTo))) return false;
    const localTime = Date.parse(m.receivedAt);
    return Number.isFinite(localTime) && Math.abs(localTime - time) <= SENT_DUPLICATE_WINDOW_MS;
  })?.id;
}
