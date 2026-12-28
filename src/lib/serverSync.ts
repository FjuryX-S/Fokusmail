/**
 * Planning of server write-back.
 *
 * The app keeps a "baseline" per IMAP message: where it lives on the server and
 * which state (folder, read, star) the server is known to have. Comparing the
 * current messages with that baseline yields exactly the actions still to be
 * sent. Because the baseline is persisted, nothing is lost on app restarts and
 * failed transfers are simply retried with the next run.
 */

import type {MailAccount, MailCategory, MailFolder, MailMessage, SyncMailbox} from '../types/mail';
import type {ServerAction, ServerActionResult} from './imapActions';
import {isInboxPath, mailboxKey, messageBelongsToMailbox, messageIdFor} from './mailboxes';
import {
  buildCategoryKeywordPatch,
  detectCategoryFromKeywords,
  getEffectiveServerSorting,
  resolveCategoryServerDestination,
} from './serverSorting';

export interface BaselineEntry {
  accountId: string;
  /** Server path of the mailbox the message currently lives in. */
  path: string;
  /** Current UID there; null when unknown (e.g. server did not report the new UID after a move). */
  uid: string | null;
  folder: MailFolder;
  isRead: boolean;
  isStarred: boolean;
  /** Last Relevant/Other category known to be synced via IMAP keywords. */
  category?: MailCategory;
}

export interface SyncState {
  baseline: Record<string, BaselineEntry>;
  /** Message ids the user permanently deleted (to be expunged on the server). */
  deleteIntents: string[];
}

export const EMPTY_SYNC_STATE: SyncState = {baseline: {}, deleteIntents: []};

export interface UidNamespaceResetOutcome {
  messages: MailMessage[];
  staleIds: string[];
  rekeyed: Record<string, string>;
  state: SyncState;
}

/**
 * Detaches messages from an obsolete IMAP UID namespace without deleting their local copies.
 * UID-based baselines and pending delete intents are invalid once UIDVALIDITY changes.
 */
export function resetMailboxUidNamespace(params: {
  messages: MailMessage[];
  state: SyncState;
  accountId: string;
  mailboxPath: string;
  nowMs?: number;
}): UidNamespaceResetOutcome {
  const {messages, state, accountId, mailboxPath} = params;
  const nowMs = params.nowMs ?? Date.now();
  const staleMessages = messages.filter((message) => messageBelongsToMailbox(message.id, accountId, mailboxPath));
  const staleIds = staleMessages.map((message) => message.id);
  const staleIdSet = new Set(staleIds);
  const rekeyed = Object.fromEntries(
    staleIds.map((id) => [id, `local-uidreset-${accountId}-${nowMs}-${id}`])
  );
  const nextBaseline = {...state.baseline};
  for (const id of staleIds) delete nextBaseline[id];
  return {
    messages: messages.map((message) => (rekeyed[message.id] ? {...message, id: rekeyed[message.id]} : message)),
    staleIds,
    rekeyed,
    state: {
      baseline: nextBaseline,
      deleteIntents: state.deleteIntents.filter((id) => !staleIdSet.has(id)),
    },
  };
}


export interface MessageLocation {
  account: MailAccount;
  path: string;
  uid: string;
}

/** Finds account, mailbox path and UID for an IMAP message id (null for demo / local messages). */
export function locateMessage(id: string, accounts: MailAccount[]): MessageLocation | null {
  if (!id.startsWith('imap-')) return null;
  let best: MessageLocation | null = null;
  let bestLen = -1;
  for (const account of accounts) {
    const prefix = `imap-${account.id}-`;
    if (!id.startsWith(prefix) || account.id.length <= bestLen) continue;
    const rest = id.slice(prefix.length);
    if (/^\d+$/.test(rest)) {
      best = {account, path: 'INBOX', uid: rest};
      bestLen = account.id.length;
      continue;
    }
    const m = /^(m[0-9a-z]+)~(\d+)$/.exec(rest);
    if (!m) continue;
    const box = (account.mailboxes ?? []).find((b) => mailboxKey(b.path) === m[1]);
    if (box) {
      best = {account, path: box.path, uid: m[2]};
      bestLen = account.id.length;
    }
  }
  return best;
}

const FOLDER_ROLE: Partial<Record<MailFolder, SyncMailbox['role']>> = {
  inbox: 'inbox',
  sent: 'sent',
  drafts: 'drafts',
  trash: 'trash',
  spam: 'junk',
  archive: 'archive',
};

/** Server mailbox that represents a FokusMail folder, or null if there is none (e.g. "starred"). */
export function destinationPath(
  folder: MailFolder,
  mailboxes: SyncMailbox[] | undefined
): string | null {
  const role = FOLDER_ROLE[folder];
  if (!role) return null;
  if (role === 'inbox') return 'INBOX';
  const box = (mailboxes ?? []).find((b) => b.role === role);
  return box ? box.path : null;
}

export interface PlannedItem {
  msgId: string;
  kind: 'flags' | 'move' | 'delete';
  action: ServerAction;
  /** Values that will be on the server once this action succeeded. */
  sent: {
    isRead?: boolean;
    isStarred?: boolean;
    category?: MailCategory;
    folder?: MailFolder;
    dest?: string;
  };
}

export interface PlannedBatch {
  accountId: string;
  path: string;
  items: PlannedItem[];
}

export interface PlanResult {
  state: SyncState;
  batches: PlannedBatch[];
}

function samePath(a: string, b: string): boolean {
  return a === b || (isInboxPath(a) && isInboxPath(b));
}

/**
 * Compares messages with the baseline.
 * `resolveDest` maps (account, folder) to a server path (see destinationPath);
 * null = no server counterpart (stays local), undefined = not known yet (retry later).
 */
export function planServerSync(
  messages: MailMessage[],
  accounts: MailAccount[],
  state: SyncState,
  resolveDest: (account: MailAccount, folder: MailFolder) => string | null | undefined
): PlanResult {
  const baseline: Record<string, BaselineEntry> = {};
  const batches = new Map<string, PlannedBatch>();
  const seen = new Set<string>();

  const push = (entry: BaselineEntry, item: PlannedItem) => {
    const key = `${entry.accountId}\u0000${entry.path}`;
    let batch = batches.get(key);
    if (!batch) {
      batch = {accountId: entry.accountId, path: entry.path, items: []};
      batches.set(key, batch);
    }
    batch.items.push(item);
  };

  for (const msg of messages) {
    const loc = locateMessage(msg.id, accounts);
    if (!loc) continue;
    seen.add(msg.id);
    const prev = state.baseline[msg.id];
    if (!prev) {
      baseline[msg.id] = {
        accountId: loc.account.id,
        path: loc.path,
        uid: loc.uid,
        folder: msg.folder,
        isRead: msg.isRead,
        isStarred: msg.isStarred,
        category: msg.category,
      };
      continue;
    }

    let entry = {...prev};
    const kwPatch =
      msg.folder === 'inbox' &&
      entry.category !== undefined &&
      msg.category !== entry.category
        ? buildCategoryKeywordPatch(msg.category, loc.account.serverSorting)
        : null;

    if (entry.uid !== null) {
      const flags: ServerAction = {op: 'flags', uid: entry.uid};
      let flagsChanged = false;
      if (msg.isRead !== entry.isRead) {
        flags.seen = msg.isRead;
        flagsChanged = true;
      }
      if (msg.isStarred !== entry.isStarred) {
        flags.flagged = msg.isStarred;
        flagsChanged = true;
      }
      if (kwPatch) {
        flags.addKeywords = kwPatch.addKeywords;
        flags.removeKeywords = kwPatch.removeKeywords;
        flagsChanged = true;
      }
      if (flagsChanged) {
        push(entry, {
          msgId: msg.id,
          kind: 'flags',
          action: flags,
          sent: {
            isRead: flags.op === 'flags' ? flags.seen : undefined,
            isStarred: flags.op === 'flags' ? flags.flagged : undefined,
            ...(kwPatch ? {category: msg.category} : {}),
          },
        });
      } else if (entry.category === undefined) {
        entry = {...entry, category: msg.category};
      }
    } else {
      // Location unknown: nothing can be sent, just follow local state.
      entry = {...entry, isRead: msg.isRead, isStarred: msg.isStarred, category: msg.category};
    }

    const filed = msg.moveTo && msg.moveTo.folder === msg.folder ? msg.moveTo : null;
    if (filed && entry.uid !== null) {
      // A rule files this mail into an own folder of the mailbox.
      if (samePath(filed.path, entry.path)) {
        entry = {...entry, folder: msg.folder};
      } else {
        push(entry, {
          msgId: msg.id,
          kind: 'move',
          action: {op: 'move', uid: entry.uid, dest: filed.path},
          sent: {folder: msg.folder, dest: filed.path},
        });
      }
    } else if (msg.folder !== entry.folder) {
      const dest = resolveDest(loc.account, msg.folder);
      if (dest === undefined) {
        // Destination unknown for now: keep the difference so it is sent later.
      } else if (dest === null || entry.uid === null || samePath(dest, entry.path)) {
        entry = {...entry, folder: msg.folder};
      } else {
        push(entry, {
          msgId: msg.id,
          kind: 'move',
          action: {op: 'move', uid: entry.uid, dest},
          sent: {folder: msg.folder, dest},
        });
      }
    } else if (msg.folder === 'inbox' && entry.uid !== null) {
      const catDest = resolveCategoryServerDestination(msg.category, msg.folder, loc.account);
      if (catDest && !samePath(catDest, entry.path)) {
        push(entry, {
          msgId: msg.id,
          kind: 'move',
          action: {op: 'move', uid: entry.uid, dest: catDest},
          sent: {folder: 'inbox', dest: catDest, category: msg.category},
        });
      }
    }
    baseline[msg.id] = entry;
  }

  // Permanent deletes the user asked for.
  const intents: string[] = [];
  for (const id of state.deleteIntents) {
    if (seen.has(id)) continue; // message is back (e.g. restored) -> intent void
    const entry = state.baseline[id];
    if (!entry || entry.uid === null || !accounts.some((a) => a.id === entry.accountId)) continue;
    push(entry, {msgId: id, kind: 'delete', action: {op: 'delete', uid: entry.uid}, sent: {}});
    baseline[id] = entry;
    intents.push(id);
  }

  return {state: {baseline, deleteIntents: intents}, batches: [...batches.values()]};
}

export interface ApplyOutcome {
  state: SyncState;
  /** old id -> new id for messages that received a new UID by moving. */
  rekeyed: Record<string, string>;
  /** ids to drop locally (moved without known UID into a synchronized mailbox, or id clash). */
  removeIds: string[];
}

/** Folds server results into the baseline. Failed actions stay pending (retried next time). */
export function applyBatchResults(
  state: SyncState,
  batch: PlannedBatch,
  results: ServerActionResult[],
  accounts: MailAccount[],
  existingIds: Set<string>
): ApplyOutcome {
  const baseline = {...state.baseline};
  let deleteIntents = [...state.deleteIntents];
  const rekeyed: Record<string, string> = {};
  const removeIds: string[] = [];
  const account = accounts.find((a) => a.id === batch.accountId);

  batch.items.forEach((item, i) => {
    const res = results[i];
    if (!res || !(res.ok || res.code === 'NOT_FOUND')) return;
    const entry = baseline[item.msgId];
    if (!entry) return;
    const gone = !res.ok; // NOT_FOUND: stop retrying, treat as settled

    if (item.kind === 'delete') {
      delete baseline[item.msgId];
      deleteIntents = deleteIntents.filter((id) => id !== item.msgId);
      return;
    }
    if (item.kind === 'flags') {
      baseline[item.msgId] = {
        ...entry,
        isRead: item.sent.isRead ?? entry.isRead,
        isStarred: item.sent.isStarred ?? entry.isStarred,
        ...(item.sent.category !== undefined ? {category: item.sent.category} : {}),
        uid: gone ? null : entry.uid,
      };
      return;
    }
    // move
    const dest = item.sent.dest as string;
    const folder = item.sent.folder as MailFolder;
    if (gone) {
      baseline[item.msgId] = {...entry, folder, uid: null};
      return;
    }
    if (res.newUid) {
      const newId = messageIdFor(batch.accountId, dest, res.newUid);
      delete baseline[item.msgId];
      if (existingIds.has(newId) || newId === item.msgId) {
        removeIds.push(item.msgId);
        return;
      }
      baseline[newId] = {
        ...entry,
        path: dest,
        uid: res.newUid,
        folder,
        ...(item.sent.category !== undefined ? {category: item.sent.category} : {}),
      };
      rekeyed[item.msgId] = newId;
      existingIds.add(newId);
      return;
    }
    const destSynced = (account?.mailboxes ?? []).some((b) => b.enabled && samePath(b.path, dest));
    if (destSynced) {
      // The next sync imports the copy from the destination; drop the old local one.
      delete baseline[item.msgId];
      removeIds.push(item.msgId);
    } else {
      baseline[item.msgId] = {
        ...entry,
        path: dest,
        uid: null,
        folder,
        ...(item.sent.category !== undefined ? {category: item.sent.category} : {}),
      };
    }
  });

  return {state: {baseline, deleteIntents}, rekeyed, removeIds};
}

/** Registers a permanent delete; ignored for ids the baseline does not know. */
export function addDeleteIntent(state: SyncState, id: string): SyncState {
  if (!state.baseline[id] || state.deleteIntents.includes(id)) return state;
  return {...state, deleteIntents: [...state.deleteIntents, id]};
}

/** Adds baseline entries for new IMAP messages (their current state counts as "on the server"). */
export function registerBaselines(
  messages: MailMessage[],
  accounts: MailAccount[],
  state: SyncState
): SyncState {
  let next: Record<string, BaselineEntry> | null = null;
  for (const msg of messages) {
    if (state.baseline[msg.id] || !msg.id.startsWith('imap-')) continue;
    const loc = locateMessage(msg.id, accounts);
    if (!loc) continue;
    if (!next) next = {...state.baseline};
    next[msg.id] = {
      accountId: loc.account.id,
      path: loc.path,
      uid: loc.uid,
      folder: msg.folder,
      isRead: msg.isRead,
      isStarred: msg.isStarred,
      category: msg.category,
    };
  }
  return next ? {...state, baseline: next} : state;
}

export const AUTO_SYNC_OPEN_COOLDOWN_MS = 60_000;

export interface ServerMessageFlagState {
  uid: string;
  isRead: boolean;
  isStarred: boolean;
  keywords?: string[];
}

export interface ReconcileFlagsResult {
  messages: MailMessage[];
  state: SyncState;
  updatedCount: number;
  removedCount: number;
  removedIds: string[];
}

/**
 * Reconciles cached messages of ONE mailbox with the latest server flags/keywords/UIDs.
 * Skips any message with an un-flushed local edit (differs from baseline) so offline
 * user changes are never overwritten by stale server state.
 */
export function reconcileServerFlags(params: {
  messages: MailMessage[];
  state: SyncState;
  account: MailAccount;
  mailboxPath: string;
  checkedUids: string[];
  serverStates: ServerMessageFlagState[];
  removeMissing?: boolean;
}): ReconcileFlagsResult {
  const {messages, state, account, mailboxPath, checkedUids, serverStates} = params;
  const removeMissing = params.removeMissing !== false;
  if (checkedUids.length === 0) {
    return {messages, state, updatedCount: 0, removedCount: 0, removedIds: []};
  }

  const checkedSet = new Set(checkedUids);
  const serverByUid = new Map<string, ServerMessageFlagState>();
  for (const s of serverStates) {
    if (checkedSet.has(s.uid)) {
      serverByUid.set(s.uid, s);
    }
  }

  const effectiveSorting = getEffectiveServerSorting(account.serverSorting);
  let updatedCount = 0;
  let removedCount = 0;
  const removedIds: string[] = [];
  let nextBaseline: Record<string, BaselineEntry> | null = null;
  let changed = false;
  const nextMessages: MailMessage[] = [];

  for (const msg of messages) {
    if (!messageBelongsToMailbox(msg.id, account.id, mailboxPath)) {
      nextMessages.push(msg);
      continue;
    }
    const uid = msg.id.slice(msg.id.lastIndexOf(isInboxPath(mailboxPath) ? '-' : '~') + 1);
    if (!checkedSet.has(uid)) {
      nextMessages.push(msg);
      continue;
    }

    const base = state.baseline[msg.id];
    // Conflict guard: preserve any local change that has not been written back yet.
    const hasPendingCustomMove = Boolean(
      msg.moveTo && msg.moveTo.folder === msg.folder && !samePath(msg.moveTo.path, mailboxPath)
    );
    const hasPendingLocalEdit = Boolean(
      hasPendingCustomMove ||
        (base &&
          (msg.isRead !== base.isRead ||
            msg.isStarred !== base.isStarred ||
            msg.folder !== base.folder ||
            (base.category !== undefined && msg.category !== base.category)))
    );
    if (hasPendingLocalEdit) {
      nextMessages.push(msg);
      continue;
    }

    const server = serverByUid.get(uid);
    if (!server) {
      if (removeMissing) {
        changed = true;
        removedCount += 1;
        removedIds.push(msg.id);
        if (state.baseline[msg.id]) {
          if (!nextBaseline) nextBaseline = {...state.baseline};
          delete nextBaseline[msg.id];
        }
        continue;
      }
      nextMessages.push(msg);
      continue;
    }

    const serverCat =
      msg.folder === 'inbox'
        ? detectCategoryFromKeywords(server.keywords, effectiveSorting.keywordMode)
        : null;
    const nextRead = server.isRead;
    const nextStarred = server.isStarred;
    const nextCat = serverCat ?? msg.category;
    const readChanged = msg.isRead !== nextRead;
    const starChanged = msg.isStarred !== nextStarred;
    const catChanged = serverCat !== null && msg.category !== serverCat;
    const kwChanged =
      server.keywords !== undefined &&
      JSON.stringify(msg.serverKeywords ?? []) !== JSON.stringify(server.keywords);

    if (readChanged || starChanged || catChanged || kwChanged) {
      changed = true;
      if (readChanged || starChanged || catChanged) updatedCount += 1;
      const updatedMsg: MailMessage = {
        ...msg,
        isRead: nextRead,
        isStarred: nextStarred,
        ...(catChanged
          ? {
              category: nextCat,
              smartCategory: nextCat,
              categorySource: 'manual' as const,
              categoryReason:
                effectiveSorting.keywordMode === 'thunderbird'
                  ? 'Server-Markierung (Thunderbird)'
                  : 'Server-Markierung',
            }
          : {}),
        ...(server.keywords !== undefined ? {serverKeywords: server.keywords} : {}),
      };
      nextMessages.push(updatedMsg);
    } else {
      nextMessages.push(msg);
    }

    if (
      !base ||
      base.isRead !== nextRead ||
      base.isStarred !== nextStarred ||
      base.category !== nextCat
    ) {
      if (!nextBaseline) nextBaseline = {...state.baseline};
      nextBaseline[msg.id] = {
        accountId: account.id,
        path: mailboxPath,
        uid,
        folder: msg.folder,
        isRead: nextRead,
        isStarred: nextStarred,
        category: nextCat,
      };
    }
  }

  return {
    messages: changed ? nextMessages : messages,
    state: nextBaseline ? {...state, baseline: nextBaseline} : state,
    updatedCount,
    removedCount,
    removedIds,
  };
}

/** Guards automatic sync on app open / foreground resume against offline or duplicate runs. */
export function shouldAutoSyncOnOpen(params: {
  vaultReady: boolean;
  enabledAccountCount: number;
  isSyncing: boolean;
  online?: boolean;
  lastAutoSyncAtMs: number;
  nowMs?: number;
  minIntervalMs?: number;
}): boolean {
  if (!params.vaultReady || params.enabledAccountCount <= 0 || params.isSyncing) return false;
  if (params.online === false) return false;
  const now = params.nowMs ?? Date.now();
  const minInterval = params.minIntervalMs ?? AUTO_SYNC_OPEN_COOLDOWN_MS;
  if (params.lastAutoSyncAtMs > 0 && now - params.lastAutoSyncAtMs < minInterval) return false;
  return true;
}
