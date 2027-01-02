import {describe, expect, it} from 'vitest';
import type {MailAccount, MailMessage, SortingRule} from '../../types/mail';
import {messageIdFor} from '../mailboxes';
import {destinationPath, planServerSync, type SyncState} from '../serverSync';
import {migrateLegacyInvoiceFolders, normalizeLegacyRules} from '../legacyFolders';

const account = {id: 'acc1', serverSorting: {keywordMode: 'off', moveOtherToFolder: false}, mailboxes: [
  {path: 'INBOX', name: 'Posteingang', role: 'inbox', target: 'inbox', enabled: true},
  {path: 'Rechnungen', name: 'Rechnungen', role: 'other', target: 'invoices', enabled: true},
  {path: 'Archive', name: 'Archiv', role: 'archive', target: 'archive', enabled: true},
]} as MailAccount;
const localRule = {
  id: 'rule1', name: 'Meine Rechnungen', matchType: 'sender', pattern: 'shop@example.org',
  targetCategory: 'relevant', createdAt: '', hitCount: 1,
  actions: {smartCategory: 'orders', targetFolder: 'invoices', markStarred: true},
} as SortingRule;

describe('retiring the local invoice folder', () => {
  it('keeps rule conditions and other actions while removing the local destination', () => {
    const [rule] = normalizeLegacyRules([localRule]);
    expect(rule).toMatchObject({id: localRule.id, name: localRule.name, pattern: localRule.pattern,
      targetCategory: 'relevant', legacyInvoiceFolder: true, actions: {smartCategory: 'relevant', markStarred: true}});
    expect(rule.actions?.targetFolder).toBeUndefined();
    expect(normalizeLegacyRules([rule])).toEqual([rule]);
  });

  it('keeps an explicit real server folder and never guesses a destination', () => {
    const [rule] = normalizeLegacyRules([{...localRule, actions: {...localRule.actions, serverFolder: 'Rechnungen'}}]);
    expect(rule.actions?.serverFolder).toBe('Rechnungen');
    expect(rule.legacyInvoiceFolder).toBeUndefined();
  });

  it('restores display folders without an IMAP move or loss of mail', () => {
    const inboxId = messageIdFor(account.id, 'INBOX', '11');
    const customId = messageIdFor(account.id, 'Rechnungen', '22');
    const messages = [inboxId, customId, 'local-1'].map(id => ({
      id, accountId: account.id, folder: 'invoices', category: 'relevant',
      isRead: false, isStarred: false, subject: 'Rechnung', body: 'Inhalt', attachments: [],
      fromName: 'Shop', fromEmail: 'shop@example.org', toEmail: 'me@example.org', preview: 'Inhalt',
      receivedAt: '2027-01-02T00:00:00Z', categoryScore: 90, categoryReason: 'Test', categorySource: 'rule',
    }) as MailMessage);
    const state: SyncState = {
      baseline: {
        [inboxId]: {accountId: account.id, path: 'INBOX', uid: '11', folder: 'invoices', isRead: false, isStarred: false, category: 'relevant'},
        [customId]: {accountId: account.id, path: 'Rechnungen', uid: '22', folder: 'invoices', isRead: false, isStarred: false, category: 'relevant'},
      },
      deleteIntents: [],
    };
    const next = migrateLegacyInvoiceFolders([account], messages, [localRule], state);
    expect(next.messages.map(m => m.id)).toEqual(messages.map(m => m.id));
    expect(next.messages.map(m => m.folder)).toEqual(['inbox', 'archive', 'inbox']);
    expect(next.accounts[0].mailboxes?.[1]).toMatchObject({path: 'Rechnungen', target: 'archive', enabled: true});
    expect(next.state.baseline[customId].path).toBe('Rechnungen');
    expect(planServerSync(next.messages, next.accounts, next.state, (a, f) => destinationPath(f, a.mailboxes)).batches).toEqual([]);
    expect(migrateLegacyInvoiceFolders(next.accounts, next.messages, next.rules, next.state)).toEqual(next);
  });
});
