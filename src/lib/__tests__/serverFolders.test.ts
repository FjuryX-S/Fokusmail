import {describe, expect, it} from 'vitest';
import type {MailAccount, MailMessage, SortingRule, SyncMailbox} from '../../types/mail';
import {applyRulesToMessages} from '../categorizer';
import {deriveSenderRules} from '../learnedFilters';
import {decodeImapUtf7} from '../mailboxes';
import {encodeImapUtf7, newFolderPath, ownFolderOptions, serverFolderFor} from '../serverFolders';
import {EMPTY_SYNC_STATE, planServerSync, registerBaselines, destinationPath} from '../serverSync';

const boxes: SyncMailbox[] = [
  {path: 'INBOX', name: 'Posteingang', role: 'inbox', target: 'inbox', enabled: true},
  {path: 'Amazon', name: 'Amazon', role: 'other', target: 'archive', enabled: true},
  {path: 'Trash', name: 'Papierkorb', role: 'trash', target: 'trash', enabled: true},
];
const account = {id: 'a', mailboxes: boxes} as MailAccount;

const rule = {
  id: 'r1',
  name: 'Amazon',
  enabled: true,
  matchMode: 'all',
  matchType: 'domain',
  pattern: 'amazon.de',
  targetCategory: 'other',
  conditions: [{id: 'c', field: 'domain', operator: 'equals', value: 'amazon.de'}],
  actions: {smartCategory: 'orders', serverFolder: 'Amazon'},
  createdAt: '',
  hitCount: 0,
} as SortingRule;

const msg = (over: Partial<MailMessage> = {}): MailMessage =>
  ({
    id: 'imap-a-1',
    accountId: 'a',
    fromEmail: 'order@amazon.de',
    fromName: 'Amazon',
    toEmail: 'me@x.de',
    subject: 'Bestellung',
    body: '',
    folder: 'inbox',
    category: 'relevant',
    categorySource: 'smart',
    categoryReason: '',
    isRead: false,
    isStarred: false,
    attachments: [],
    ...over,
  }) as MailMessage;

const resolve = (acc: MailAccount, folder: MailMessage['folder']) => destinationPath(folder, acc.mailboxes);
const apply = (list: MailMessage[]) =>
  applyRulesToMessages(list, [rule], 'balanced', [], {applyFolderActions: true, accounts: [account]}).messages;

describe('own folders', () => {
  it('lists only own folders, once', () => {
    expect(ownFolderOptions([account, account])).toEqual([{path: 'Amazon', name: 'Amazon'}]);
  });

  it('returns null for unknown folders or accounts', () => {
    expect(serverFolderFor(account, 'Nope')).toBeNull();
    expect(serverFolderFor(undefined, 'Amazon')).toBeNull();
    expect(serverFolderFor(account, undefined)).toBeNull();
  });

  it('a rule files matching mails and the server move is planned', () => {
    const [filed] = apply([msg()]);
    expect(filed).toMatchObject({folder: 'archive', moveTo: {path: 'Amazon', folder: 'archive'}});
    const state = registerBaselines([msg()], [account], EMPTY_SYNC_STATE);
    const plan = planServerSync([filed], [account], state, resolve);
    expect(plan.batches[0].items.map((i) => i.action)).toContainEqual({op: 'move', uid: '1', dest: 'Amazon'});
  });

  it('a later user move wins over the rule folder', () => {
    const [filed] = apply([msg()]);
    const state = registerBaselines([msg()], [account], EMPTY_SYNC_STATE);
    const plan = planServerSync([{...filed, folder: 'trash'}], [account], state, resolve);
    expect(plan.batches[0].items.map((i) => i.action)).toContainEqual({op: 'move', uid: '1', dest: 'Trash'});
  });

  it('a learned sender rule keeps the folder of the domain rule', () => {
    const moved = msg({category: 'other', categorySource: 'manual', categoryReason: 'Manuell verschoben'});
    expect(deriveSenderRules([moved], [rule]).rules[0].actions?.serverFolder).toBe('Amazon');
  });
});

describe('new folder names', () => {
  it.each(['Amazon', 'Bücher', 'A & B', 'Verträge/Ärzte', '日本'])('%s survives encoding', (name) => {
    expect(decodeImapUtf7(encodeImapUtf7(name))).toBe(name);
  });
  it('uses the IMAP encoding', () => {
    expect(encodeImapUtf7('Entwürfe')).toBe('Entw&APw-rfe');
    expect(newFolderPath(' /Amazon/ ')).toEqual({path: 'Amazon'});
  });
  it.each(['', '  ', 'inbox', 'a*', 'a\nb', 'x'.repeat(101)])('rejects %j', (name) => {
    expect(newFolderPath(name)).toHaveProperty('error');
  });
});
