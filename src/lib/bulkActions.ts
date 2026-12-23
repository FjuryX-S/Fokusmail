/** Actions applied to several selected mails at once. */

import type {MailCategory, MailFolder, MailMessage} from '../types/mail';

export type BulkAction =
  | 'read'
  | 'unread'
  | 'star'
  | 'unstar'
  | 'archive'
  | 'delete'
  | 'spam'
  | 'inbox'
  | 'relevant'
  | 'other';

export type MoveDialogTarget =
  | {kind: 'folder'; folder: MailFolder; label: string}
  | {kind: 'category'; category: MailCategory; label: string}
  | {kind: 'mailbox'; path: string; folder: MailFolder; label: string};

function change(m: MailMessage, action: BulkAction): MailMessage {
  switch (action) {
    case 'read':
      return {...m, isRead: true};
    case 'unread':
      return {...m, isRead: false};
    case 'star':
      return {...m, isStarred: true};
    case 'unstar':
      return {...m, isStarred: false};
    case 'archive':
      return {...m, folder: 'archive', moveTo: undefined, snoozedUntil: undefined};
    case 'delete':
      return {...m, folder: 'trash', moveTo: undefined, snoozedUntil: undefined};
    case 'spam':
      return {...m, folder: 'spam', moveTo: undefined, snoozedUntil: undefined};
    case 'inbox':
      return {...m, folder: 'inbox', moveTo: undefined, snoozedUntil: undefined};
    case 'relevant':
    case 'other':
      return {
        ...m,
        category: action,
        smartCategory: action,
        categorySource: 'manual',
        categoryReason: 'Mehrfachauswahl',
      };
  }
}

export function applyBulkAction(
  messages: MailMessage[],
  ids: Set<string>,
  action: BulkAction
): MailMessage[] {
  return messages.map((m) => (ids.has(m.id) ? change(m, action) : m));
}

export function applyBulkMove(
  messages: MailMessage[],
  ids: Set<string>,
  target: MoveDialogTarget
): MailMessage[] {
  return messages.map((m) => {
    if (!ids.has(m.id)) return m;
    if (target.kind === 'folder') {
      return {...m, folder: target.folder, moveTo: undefined, snoozedUntil: undefined};
    }
    if (target.kind === 'category') {
      return {
        ...m,
        folder: 'inbox',
        moveTo: undefined,
        category: target.category,
        smartCategory: target.category,
        categorySource: 'manual',
        categoryReason: 'Verschoben',
        snoozedUntil: undefined,
      };
    }
    return {
      ...m,
      folder: target.folder,
      moveTo: {path: target.path, folder: target.folder},
      snoozedUntil: undefined,
    };
  });
}

/** Undo: puts the remembered versions back, leaving all other mails as they are now. */
export function restoreMessages(current: MailMessage[], before: MailMessage[]): MailMessage[] {
  const previous = new Map(before.map((m) => [m.id, m]));
  return current.map((m) => previous.get(m.id) ?? m);
}
