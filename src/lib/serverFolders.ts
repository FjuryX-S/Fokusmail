/** Rules that file mails into an own folder of the mailbox. */

import type {MailAccount, MailFolder, MailMessage} from '../types/mail';

/** Target of a rule folder for one account; null when the account has no such folder. */
export function serverFolderFor(
  account: Pick<MailAccount, 'mailboxes'> | undefined,
  path: string | undefined
): {path: string; folder: MailFolder} | null {
  if (!path) return null;
  const box = account?.mailboxes?.find((b) => b.path === path);
  return box ? {path: box.path, folder: box.target} : null;
}

/** Selectable own folders of all accounts (each path once). */
export function ownFolderOptions(accounts: MailAccount[]): Array<{path: string; name: string}> {
  const byPath = new Map<string, string>();
  for (const account of accounts) {
    for (const box of account.mailboxes ?? []) {
      if (box.role === 'other' && !byPath.has(box.path)) byPath.set(box.path, box.name);
    }
  }
  return [...byPath]
    .map(([path, name]) => ({path, name}))
    .sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

export type MoveTarget = NonNullable<MailMessage['moveTo']>;
