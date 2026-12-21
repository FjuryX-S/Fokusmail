/** Actions applied to several selected mails at once. */

import type {MailMessage} from '../types/mail';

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
      return {...m, folder: 'archive', snoozedUntil: undefined};
    case 'delete':
      return {...m, folder: 'trash', snoozedUntil: undefined};
    case 'spam':
      return {...m, folder: 'spam', snoozedUntil: undefined};
    case 'inbox':
      return {...m, folder: 'inbox', snoozedUntil: undefined};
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

/** Undo: puts the remembered versions back, leaving all other mails as they are now. */
export function restoreMessages(current: MailMessage[], before: MailMessage[]): MailMessage[] {
  const previous = new Map(before.map((m) => [m.id, m]));
  return current.map((m) => previous.get(m.id) ?? m);
}
