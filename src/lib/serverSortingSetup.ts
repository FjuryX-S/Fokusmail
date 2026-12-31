/** Provision a real IMAP folder before enabling physical sorting. */
import type {MailAccount, SyncMailbox} from '../types/mail';
import {createMailbox, listMailboxes, loadAccountCredentials} from './imapClient';
import {buildMailboxSettings, isInboxPath} from './mailboxes';
import {getEffectiveServerSorting, normalizeOtherFolderPath} from './serverSorting';

export type ServerSortingSetupResult =
  | {ok: true; patch: Partial<MailAccount>}
  | {ok: false; message: string};

export async function enableServerSorting(account: MailAccount, rawPath?: string): Promise<ServerSortingSetupResult> {
  const sorting = getEffectiveServerSorting(account.serverSorting);
  const target = normalizeOtherFolderPath(rawPath ?? sorting.otherFolderPath);
  if (isInboxPath(target)) return {ok: false, message: 'Bitte wähle einen eigenen Ordner für Sonstiges.'};
  const creds = await loadAccountCredentials(account.id);
  if (!creds) return {ok: false, message: 'Bitte melde dich zuerst beim Konto an.'};
  const login = {imapHost: account.imapHost, imapPort: account.imapPort, username: creds.username, password: creds.password};
  const created = await createMailbox({...login, mailbox: target});
  if (!created.ok) return {ok: false, message: created.message};
  const listed = await listMailboxes(login);
  if (!listed.ok) return {ok: false, message: 'Der Ordner wurde angelegt, aber die Ordnerliste konnte nicht geprüft werden. Bitte erneut versuchen.'};
  const boxes = buildMailboxSettings(listed.mailboxes, account.mailboxes);
  const box = boxes.find(b => b.path === target) ??
    boxes.find(b => b.path.toLowerCase() === target.toLowerCase());
  if (!box || box.role !== 'other') return {ok: false, message: 'Der Server meldet keinen geeigneten eigenen Ordner zurück.'};
  const mailboxes: SyncMailbox[] = boxes.map(b => b.path === box.path ? {...b, enabled: true, target: 'inbox'} : b);
  return {ok: true, patch: {
    serverSorting: {...sorting, moveOtherToFolder: true, otherFolderPath: box.path},
    serverSortingPromptAnswered: true,
    mailboxes,
    mailboxesLoadedAt: new Date().toISOString(),
  }};
}
