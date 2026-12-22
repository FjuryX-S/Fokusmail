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

/** Modified UTF-7 (RFC 3501 5.1.3), the encoding IMAP uses for non-ASCII folder names. */
export function encodeImapUtf7(input: string): string {
  return input.replace(/&|[^\x20-\x7e]+/g, (run) => {
    if (run === '&') return '&-';
    let bytes = '';
    for (let i = 0; i < run.length; i += 1) {
      const code = run.charCodeAt(i);
      bytes += String.fromCharCode(code >> 8, code & 0xff);
    }
    return `&${btoa(bytes).replace(/=+$/, '').replace(/\//g, ',')}-`;
  });
}

/** Validates a folder name typed by the user and returns the server path. */
export function newFolderPath(raw: string): {path: string} | {error: string} {
  const name = raw.trim().replace(/^\/+|\/+$/g, '');
  if (!name) return {error: 'Bitte gib einen Ordnernamen ein.'};
  if (name.length > 100) return {error: 'Der Ordnername ist zu lang.'};
  if (/[\x00-\x1f\x7f*%]/.test(name)) return {error: 'Der Ordnername enthält unzulässige Zeichen.'};
  if (name.toUpperCase() === 'INBOX') return {error: 'Dieser Name ist für den Posteingang reserviert.'};
  return {path: encodeImapUtf7(name)};
}
