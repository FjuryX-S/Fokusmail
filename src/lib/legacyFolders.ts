/** Retire the local-only invoices folder without deleting or moving server mail. */
import type {MailAccount, MailMessage, SortingRule} from '../types/mail';
import {defaultTargetForRole, isInboxPath} from './mailboxes';
import {locateMessage, type SyncState} from './serverSync';
import {matchesOtherFolder, getEffectiveServerSorting} from './serverSorting';

export function normalizeLegacyRules(rules: SortingRule[]): SortingRule[] {
  return rules.map((rule) => {
    const actions = rule.actions;
    if (!actions || (actions.smartCategory !== 'orders' && actions.targetFolder !== 'invoices')) return rule;
    const removedLocalFolder = actions.targetFolder === 'invoices';
    return {
      ...rule,
      ...(actions.smartCategory === 'orders' ? {targetCategory: 'relevant' as const} : {}),
      ...(removedLocalFolder && !actions.serverFolder ? {legacyInvoiceFolder: true} : {}),
      actions: {
        ...actions,
        ...(actions.smartCategory === 'orders' ? {smartCategory: 'relevant' as const} : {}),
        ...(removedLocalFolder ? {targetFolder: undefined} : {}),
      },
    };
  });
}

export function migrateLegacyInvoiceFolders(
  accounts: MailAccount[], messages: MailMessage[], rules: SortingRule[], state: SyncState
) {
  const nextAccounts = accounts.map((account) => ({
    ...account,
    mailboxes: account.mailboxes?.map((box) => box.target === 'invoices'
      ? {...box, target: defaultTargetForRole(box.role)} : box),
  }));
  const baseline = {...state.baseline};
  const nextMessages = messages.map((message): MailMessage => {
    if (message.folder !== 'invoices' && message.moveTo?.folder !== 'invoices') return message;
    const location = locateMessage(message.id, nextAccounts);
    const entry = baseline[message.id];
    const account = nextAccounts.find((a) => a.id === message.accountId);
    // A cached server UID identifies the actual mailbox, not the old local view.
    const path = location?.path ?? entry?.path;
    const box = account?.mailboxes?.find((b) => b.path === path);
    const isOther = Boolean(path && account && matchesOtherFolder(path, getEffectiveServerSorting(account.serverSorting)));
    const folder = !path || isInboxPath(path) || isOther ? 'inbox' : box?.target ?? 'archive';
    // Match the baseline to the corrected display location. Do not schedule an IMAP MOVE.
    if (entry) baseline[message.id] = {...entry, folder};
    const {moveTo, ...rest} = message;
    // Keep an explicitly selected real destination if it still exists.
    const destination = moveTo && account?.mailboxes?.find((b) => b.path === moveTo.path);
    if (destination && moveTo?.folder !== 'invoices') {
      return {...rest, folder: destination.target, moveTo: {path: destination.path, folder: destination.target}};
    }
    return {...rest, folder};
  });
  return {accounts: nextAccounts, messages: nextMessages, rules: normalizeLegacyRules(rules), state: {...state, baseline}};
}
