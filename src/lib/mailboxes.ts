/**
 * IMAP-Ordnerverwaltung: Dekodierung von modifiziertem UTF-7, RFC-6154-Rollen-Erkennung,
 * hierarchische Sortierung und Auswahl der in der Navigation sichtbaren Unterordner.
 */
import type {MailboxRole, MailboxSyncDepth, MailFolder, SyncMailbox} from '../types/mail';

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

export interface MailboxHierarchyInfo {
  depth: number;
  displayName: string;
  parentPath: string | null;
  isSubfolder: boolean;
}

/** Resolves tree depth and leaf display name for a mailbox using its IMAP delimiter. */
export function getMailboxHierarchy(
  mailbox: Pick<SyncMailbox, 'path' | 'name' | 'delimiter'>
): MailboxHierarchyInfo {
  if (isInboxPath(mailbox.path)) {
    return {depth: 0, displayName: 'Posteingang', parentPath: null, isSubfolder: false};
  }
  const delim = mailbox.delimiter && mailbox.delimiter.length > 0
    ? mailbox.delimiter
    : mailbox.name.includes('/')
      ? '/'
      : null;
  if (!delim) {
    return {depth: 0, displayName: mailbox.name, parentPath: null, isSubfolder: false};
  }
  const rawParts = mailbox.path.split(delim).filter(Boolean);
  const nameParts = mailbox.name.split(delim).filter(Boolean);
  if (rawParts.length <= 1) {
    return {depth: 0, displayName: mailbox.name, parentPath: null, isSubfolder: false};
  }
  return {
    depth: rawParts.length - 1,
    displayName: decodeImapUtf7(nameParts[nameParts.length - 1] || rawParts[rawParts.length - 1]),
    parentPath: rawParts.slice(0, -1).join(delim),
    isSubfolder: true,
  };
}

/**
 * Sorts mailboxes so subfolders always appear directly underneath their parent folder
 * while keeping standard top-level role order intact.
 */
export function sortMailboxesHierarchically(mailboxes: SyncMailbox[]): SyncMailbox[] {
  const getRootKey = (m: SyncMailbox): string => {
    const delim = m.delimiter && m.delimiter.length > 0 ? m.delimiter : m.name.includes('/') ? '/' : null;
    if (!delim) return m.path;
    const parts = m.path.split(delim).filter(Boolean);
    return parts[0] || m.path;
  };

  const rootRoleMap = new Map<string, MailboxRole>();
  const rootNameMap = new Map<string, string>();
  for (const m of mailboxes) {
    const key = getRootKey(m);
    const info = getMailboxHierarchy(m);
    if (info.depth === 0) {
      rootRoleMap.set(key, m.role);
      rootNameMap.set(key, m.name);
    } else if (!rootRoleMap.has(key)) {
      rootRoleMap.set(key, isInboxPath(key) ? 'inbox' : 'other');
      rootNameMap.set(key, isInboxPath(key) ? 'Posteingang' : decodeImapUtf7(key));
    }
  }

  return [...mailboxes].sort((a, b) => {
    const keyA = getRootKey(a);
    const keyB = getRootKey(b);
    if (keyA !== keyB) {
      const ra = ROLE_ORDER.indexOf(rootRoleMap.get(keyA) ?? 'other');
      const rb = ROLE_ORDER.indexOf(rootRoleMap.get(keyB) ?? 'other');
      if (ra !== rb) return ra - rb;
      const na = rootNameMap.get(keyA) ?? keyA;
      const nb = rootNameMap.get(keyB) ?? keyB;
      const rootCmp = na.localeCompare(nb, 'de');
      if (rootCmp !== 0) return rootCmp;
    }
    const ha = getMailboxHierarchy(a);
    const hb = getMailboxHierarchy(b);
    if (ha.depth !== hb.depth && (ha.depth === 0 || hb.depth === 0)) {
      return ha.depth - hb.depth;
    }
    return a.name.localeCompare(b.name, 'de');
  });
}

/**
 * Returns physical IMAP folders that should be listed inside the burger menu:
 * every custom folder and every subfolder (plus non-standard archive mailboxes).
 */
export function getNavCustomMailboxes(mailboxes: SyncMailbox[] | undefined): SyncMailbox[] {
  if (!mailboxes || mailboxes.length === 0) return [];
  const filtered = mailboxes.filter((m) => {
    if (isInboxPath(m.path)) return false;
    const info = getMailboxHierarchy(m);
    if (m.role === 'other' || info.isSubfolder) return true;
    // Skip duplicate top-level standard folders already shown above in the burger menu
    return false;
  });
  return sortMailboxesHierarchically(filtered);
}

/**
 * Builds the settings list from a server listing. Choices the user already made
 * (enabled / target folder) are kept for mailboxes that still exist.
 * When `autoEnableSubfolders` is true, discovered custom folders and subfolders
 * (except Trash/Junk/\All duplicates) are enabled automatically.
 */
export function buildMailboxSettings(
  listed: ListedMailbox[],
  existing: SyncMailbox[] = [],
  options?: {autoEnableSubfolders?: boolean}
): SyncMailbox[] {
  const previous = new Map(existing.map((m) => [m.path, m]));
  const seen = new Set<string>();
  const result: SyncMailbox[] = [];

  for (const box of listed) {
    if (!box.path || seen.has(box.path)) continue;
    if (box.attributes.some((a) => /^\\(noselect|nonexistent)$/i.test(a))) continue;
    seen.add(box.path);

    const role = detectMailboxRole(box);
    const isAllMailDuplicate = box.attributes.some((a) => a.toLowerCase() === '\\all');
    const name = isInboxPath(box.path) ? 'Posteingang' : decodeImapUtf7(box.path);
    const delim = box.delimiter ?? undefined;
    const info = getMailboxHierarchy({path: box.path, name, delimiter: delim});
    const autoEnableCustom =
      Boolean(options?.autoEnableSubfolders) &&
      !isAllMailDuplicate &&
      role !== 'junk' &&
      role !== 'trash' &&
      (role === 'other' || info.isSubfolder);

    const old = previous.get(box.path);
    result.push({
      path: box.path,
      name,
      role,
      target: old?.target && old.target !== 'invoices' ? old.target : defaultTargetForRole(role),
      enabled: old ? old.enabled : ENABLED_BY_DEFAULT.includes(role) || autoEnableCustom,
      ...(delim ? {delimiter: delim} : {}),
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

/**
 * A manual folder refresh is not a full synchronization. Standard folders
 * use their actual server role, never every custom folder mapped to "archive".
 * An explicitly opened server folder is matched by its exact path.
 */
export function selectRefreshMailboxes(
  mailboxes: SyncMailbox[],
  folder: MailFolder | undefined,
  path?: string,
  otherPath?: string
): SyncMailbox[] {
  if (path !== undefined) return mailboxes.filter(box => box.path === path);
  if (!folder) return [];
  const role: Partial<Record<MailFolder, MailboxRole>> = {
    inbox: 'inbox', starred: 'inbox', sent: 'sent', drafts: 'drafts',
    archive: 'archive', spam: 'junk', trash: 'trash',
  };
  return mailboxes.filter(box => {
    if (folder === 'inbox' && otherPath && box.path.toLowerCase() === otherPath.toLowerCase()) return true;
    return box.role === role[folder] && box.target === folder;
  });
}

export interface PullRefreshTarget {
  /** Specific account id to refresh, or undefined for all enabled accounts. */
  accountId?: string;
  /** Specific physical IMAP mailbox path (when viewing a custom folder / subfolder). */
  mailboxPath?: string;
  /** Logical folder to refresh when no physical mailbox is selected. */
  folderOnly: MailFolder;
  /** Human-readable German label for progress pill and completion toast. */
  label: string;
}

/**
 * Resolves which account/folder pull-to-refresh should reload so pulling down only
 * refreshes the currently viewed folder (or Posteingang for smart/virtual inbox views)
 * instead of every IMAP folder.
 */
export function resolvePullRefreshTarget(params: {
  activeAccountId: string;
  activeFolder: MailFolder;
  activeMailbox?: {accountId: string; path: string; name?: string} | null;
  folderLabel?: string;
}): PullRefreshTarget {
  if (params.activeMailbox) {
    const cleanName = params.activeMailbox.name?.trim();
    const label = cleanName || params.folderLabel?.trim() || params.activeMailbox.path;
    return {
      accountId: params.activeMailbox.accountId,
      mailboxPath: params.activeMailbox.path,
      folderOnly: params.activeFolder,
      label,
    };
  }
  const effectiveFolder: MailFolder =
    params.activeFolder === 'starred' || params.activeFolder === 'invoices'
      ? 'inbox'
      : params.activeFolder;
  const label =
    effectiveFolder === 'inbox'
      ? 'Posteingang'
      : params.folderLabel?.trim() || 'Ordner';
  return {
    accountId: params.activeAccountId !== 'all' ? params.activeAccountId : undefined,
    folderOnly: effectiveFolder,
    label,
  };
}

// ---------------------------------------------------------------------------
// Smart incremental sync budgets & stopping rules
// ---------------------------------------------------------------------------

export interface MailboxSyncBudget {
  /** Max messages fetched during automatic sync (older messages load on demand). */
  initialLimit: number;
  /** Older messages fetched per tap on "Ältere Nachrichten laden". */
  loadMoreStep: number;
  /** Number of messages requested per IMAP round-trip. */
  batchSize: number;
  /** Maximum BODY.PEEK[TEXT] byte count fetched per email. */
  bodyBytes: number;
  /** Stop paging older batches once the oldest message in a batch exceeds this age (days). */
  maxAgeDays?: number;
}

const SYNC_BUDGETS: Record<MailboxSyncDepth, Record<MailboxRole, MailboxSyncBudget>> = {
  compact: {
    inbox: {initialLimit: 50, loadMoreStep: 50, batchSize: 20, bodyBytes: 65_536},
    sent: {initialLimit: 30, loadMoreStep: 50, batchSize: 15, bodyBytes: 49_152, maxAgeDays: 30},
    drafts: {initialLimit: 25, loadMoreStep: 25, batchSize: 15, bodyBytes: 49_152},
    archive: {initialLimit: 25, loadMoreStep: 50, batchSize: 15, bodyBytes: 32_768, maxAgeDays: 30},
    other: {initialLimit: 25, loadMoreStep: 50, batchSize: 15, bodyBytes: 32_768, maxAgeDays: 30},
    junk: {initialLimit: 15, loadMoreStep: 30, batchSize: 15, bodyBytes: 32_768, maxAgeDays: 14},
    trash: {initialLimit: 15, loadMoreStep: 30, batchSize: 15, bodyBytes: 32_768, maxAgeDays: 14},
  },
  smart: {
    inbox: {initialLimit: 150, loadMoreStep: 100, batchSize: 40, bodyBytes: 262_144},
    sent: {initialLimit: 100, loadMoreStep: 100, batchSize: 30, bodyBytes: 98_304, maxAgeDays: 90},
    drafts: {initialLimit: 50, loadMoreStep: 50, batchSize: 25, bodyBytes: 98_304},
    archive: {initialLimit: 50, loadMoreStep: 100, batchSize: 25, bodyBytes: 49_152, maxAgeDays: 60},
    other: {initialLimit: 50, loadMoreStep: 100, batchSize: 25, bodyBytes: 49_152, maxAgeDays: 60},
    junk: {initialLimit: 30, loadMoreStep: 50, batchSize: 25, bodyBytes: 49_152, maxAgeDays: 30},
    trash: {initialLimit: 30, loadMoreStep: 50, batchSize: 25, bodyBytes: 49_152, maxAgeDays: 30},
  },
  full: {
    inbox: {initialLimit: 2000, loadMoreStep: 200, batchSize: 50, bodyBytes: 262_144},
    sent: {initialLimit: 500, loadMoreStep: 200, batchSize: 40, bodyBytes: 131_072},
    drafts: {initialLimit: 250, loadMoreStep: 100, batchSize: 30, bodyBytes: 131_072},
    archive: {initialLimit: 500, loadMoreStep: 200, batchSize: 35, bodyBytes: 65_536},
    other: {initialLimit: 500, loadMoreStep: 200, batchSize: 35, bodyBytes: 65_536},
    junk: {initialLimit: 250, loadMoreStep: 100, batchSize: 35, bodyBytes: 65_536},
    trash: {initialLimit: 250, loadMoreStep: 100, batchSize: 35, bodyBytes: 65_536},
  },
};

export function getMailboxSyncBudget(
  role: MailboxRole,
  depth: MailboxSyncDepth = 'smart',
  options?: {dataSaver?: boolean}
): MailboxSyncBudget {
  const effectiveDepth: MailboxSyncDepth =
    options?.dataSaver && depth !== 'full' ? 'compact' : depth;
  const table = SYNC_BUDGETS[effectiveDepth] ?? SYNC_BUDGETS.smart;
  const base = table[role] ?? table.other;
  if (options?.dataSaver && effectiveDepth === 'full') {
    return {
      ...base,
      batchSize: Math.min(base.batchSize, 25),
      bodyBytes: Math.min(base.bodyBytes, 65_536),
    };
  }
  return base;
}

/**
 * Returns true when data usage should be minimized (app power-saver enabled,
 * browser/OS Data Saver flag active, or cellular connection detected).
 */
export function detectMobileDataSaver(powerSaver?: boolean): boolean {
  if (powerSaver) return true;
  if (typeof navigator === 'undefined') return false;
  const conn = (navigator as Navigator & {
    connection?: {saveData?: boolean; type?: string};
  }).connection;
  if (!conn) return false;
  return Boolean(conn.saveData || conn.type === 'cellular');
}

/**
 * Extracts newest cached numeric IMAP UIDs for a mailbox so the server skips
 * re-downloading email bodies that are already stored locally.
 */
export function extractMailboxUids(
  messages: Array<{id: string}>,
  accountId: string,
  path: string,
  maxCount = 500
): string[] {
  const prefix = messageIdPrefix(accountId, path);
  const uids: string[] = [];
  for (const m of messages) {
    if (!m.id.startsWith(prefix)) continue;
    const rest = m.id.slice(prefix.length);
    if (/^\d{1,20}$/.test(rest)) {
      uids.push(rest);
      if (uids.length >= maxCount) break;
    }
  }
  return uids;
}

/**
 * Orders enabled mailboxes so the user sees fresh content immediately:
 * 1) INBOX, 2) mailboxes mapped to the currently viewed folder, 3) sent/drafts, 4) rest.
 */
export function orderMailboxesForSync(
  mailboxes: SyncMailbox[],
  activeFolder: MailFolder
): SyncMailbox[] {
  const priority = (m: SyncMailbox): number => {
    if (isInboxPath(m.path)) return 0;
    if (m.target === activeFolder) return 1;
    if (m.role === 'sent') return 2;
    if (m.role === 'drafts') return 3;
    if (m.role === 'archive') return 4;
    return 5;
  };
  return [...mailboxes].sort((a, b) => priority(a) - priority(b));
}

export interface StopSyncParams {
  forceFull: boolean;
  /** True when the app had zero local messages for this mailbox before this run started. */
  isInitialEmpty: boolean;
  batchNewCount: number;
  batchSize: number;
  fetchedUpTo: number;
  hasMore: boolean;
  budget: MailboxSyncBudget;
  oldestBatchTimestampMs?: number;
  nowMs?: number;
}

/**
 * Decides whether paging older messages from a mailbox should stop after the current batch.
 * Prevents re-downloading hundreds of already-known mails when a server folder is larger than
 * the local cap, and enforces per-role age windows during smart/compact sync.
 */
export function shouldStopMailboxSync(params: StopSyncParams): boolean {
  if (params.batchSize === 0 || !params.hasMore) return true;
  if (!params.forceFull && params.fetchedUpTo >= params.budget.initialLimit) return true;
  if (!params.forceFull && !params.isInitialEmpty && params.batchNewCount === 0) return true;
  if (
    !params.forceFull &&
    params.budget.maxAgeDays !== undefined &&
    params.oldestBatchTimestampMs !== undefined &&
    Number.isFinite(params.oldestBatchTimestampMs)
  ) {
    const now = params.nowMs ?? Date.now();
    const cutoff = now - params.budget.maxAgeDays * 86_400_000;
    if (params.oldestBatchTimestampMs < cutoff) return true;
  }
  return false;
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
