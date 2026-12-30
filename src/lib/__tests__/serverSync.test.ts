import {describe, expect, it} from 'vitest';
import type {MailAccount, MailFolder, MailMessage, SyncMailbox} from '../../types/mail';
import {messageIdFor} from '../mailboxes';
import {
  AUTO_SYNC_OPEN_COOLDOWN_MS,
  EMPTY_SYNC_STATE,
  addDeleteIntent,
  applyBatchResults,
  destinationPath,
  locateMessage,
  planServerSync,
  reconcileServerFlags,
  registerBaselines,
  resetMailboxUidNamespace,
  shouldAutoSyncOnOpen,
  type SyncState,
} from '../serverSync';

const mailboxes: SyncMailbox[] = [
  {path: 'INBOX', name: 'Posteingang', role: 'inbox', target: 'inbox', enabled: true},
  {path: 'Sent', name: 'Gesendet', role: 'sent', target: 'sent', enabled: true},
  {path: 'Archive', name: 'Archiv', role: 'archive', target: 'archive', enabled: false},
  {path: 'Trash', name: 'Papierkorb', role: 'trash', target: 'trash', enabled: true},
  {path: 'Junk', name: 'Spam', role: 'junk', target: 'spam', enabled: false},
];

const account = (over: Partial<MailAccount> = {}): MailAccount =>
  ({id: 'acc1', mailboxes, ...over}) as MailAccount;

const msg = (id: string, over: Partial<MailMessage> = {}): MailMessage =>
  ({id, accountId: 'acc1', folder: 'inbox', isRead: false, isStarred: false, ...over}) as MailMessage;

const resolver = (acc: MailAccount, folder: MailFolder) => destinationPath(folder, acc.mailboxes);

describe('resetMailboxUidNamespace', () => {
  it('detaches messages from the changed mailbox and clears only their UID-bound sync state', () => {
    const inboxId = messageIdFor('acc1', 'INBOX', '42');
    const archiveId = messageIdFor('acc1', 'Archive', '7');
    const messages = [
      msg(inboxId, {hasHtmlBody: true}),
      msg(archiveId, {folder: 'archive'}),
      msg('local-draft-1', {folder: 'drafts'}),
    ];
    const state: SyncState = {
      baseline: {
        [inboxId]: {accountId: 'acc1', path: 'INBOX', uid: '42', folder: 'inbox', isRead: false, isStarred: false},
        [archiveId]: {accountId: 'acc1', path: 'Archive', uid: '7', folder: 'archive', isRead: false, isStarred: false},
      },
      deleteIntents: [inboxId, archiveId],
    };

    const result = resetMailboxUidNamespace({messages, state, accountId: 'acc1', mailboxPath: 'INBOX', nowMs: 123});

    expect(result.staleIds).toEqual([inboxId]);
    expect(result.rekeyed[inboxId]).toBe(`local-uidreset-acc1-123-${inboxId}`);
    expect(result.messages[0].id).toBe(result.rekeyed[inboxId]);
    expect(result.messages[0].hasHtmlBody).toBe(true);
    expect(result.messages[1]).toEqual(messages[1]);
    expect(result.messages[2]).toEqual(messages[2]);
    expect(result.state.baseline).not.toHaveProperty(inboxId);
    expect(result.state.baseline[archiveId]).toEqual(state.baseline[archiveId]);
    expect(result.state.deleteIntents).toEqual([archiveId]);
    expect(state.baseline).toHaveProperty(inboxId);
    expect(state.deleteIntents).toContain(inboxId);
  });
});

  it('resets only the exact account and custom mailbox namespace', () => {
    const targetId = messageIdFor('acc1', 'Projects/2026', '17');
    const otherAccountId = messageIdFor('acc2', 'Projects/2026', '17');
    const otherMailboxId = messageIdFor('acc1', 'Archive', '17');
    const messages = [
      msg(targetId),
      msg(otherAccountId, {accountId: 'acc2'}),
      msg(otherMailboxId, {folder: 'archive'}),
    ];
    const state: SyncState = {
      baseline: Object.fromEntries(
        [targetId, otherAccountId, otherMailboxId].map((id) => [
          id,
          {accountId: id === otherAccountId ? 'acc2' : 'acc1', path: id === otherMailboxId ? 'Archive' : 'Projects/2026', uid: '17', folder: 'inbox', isRead: false, isStarred: false},
        ])
      ),
      deleteIntents: [targetId, otherAccountId, otherMailboxId],
    };

    const result = resetMailboxUidNamespace({
      messages,
      state,
      accountId: 'acc1',
      mailboxPath: 'Projects/2026',
      nowMs: 456,
    });

    expect(result.staleIds).toEqual([targetId]);
    expect(result.messages.map((item) => item.id)).toEqual([
      result.rekeyed[targetId],
      otherAccountId,
      otherMailboxId,
    ]);
    expect(result.state.baseline).not.toHaveProperty(targetId);
    expect(result.state.baseline[otherAccountId]).toEqual(state.baseline[otherAccountId]);
    expect(result.state.baseline[otherMailboxId]).toEqual(state.baseline[otherMailboxId]);
    expect(result.state.deleteIntents).toEqual([otherAccountId, otherMailboxId]);
  });
  
describe('locateMessage', () => {
  const accs = [account()];
  it('finds inbox messages', () => {
    expect(locateMessage('imap-acc1-42', accs)).toMatchObject({path: 'INBOX', uid: '42'});
  });
  it('finds messages of other mailboxes through the hash', () => {
    const id = messageIdFor('acc1', 'Trash', '7');
    expect(locateMessage(id, accs)).toMatchObject({path: 'Trash', uid: '7'});
  });
  it('returns null for local, demo and unknown ids', () => {
    expect(locateMessage('sent-123', accs)).toBeNull();
    expect(locateMessage('demo-1', accs)).toBeNull();
    expect(locateMessage('imap-other-1', accs)).toBeNull();
    expect(locateMessage('imap-acc1-mzzzz~3', accs)).toBeNull();
    expect(locateMessage('imap-acc1-abc', accs)).toBeNull();
  });
  it('prefers the longest matching account id', () => {
    const list = [account({id: 'a'}), account({id: 'a-b'})];
    expect(locateMessage('imap-a-b-5', list)?.account.id).toBe('a-b');
  });
});

describe('destinationPath', () => {
  it('maps folders to roles', () => {
    expect(destinationPath('inbox', undefined)).toBe('INBOX');
    expect(destinationPath('trash', mailboxes)).toBe('Trash');
    expect(destinationPath('spam', mailboxes)).toBe('Junk');
    expect(destinationPath('archive', mailboxes)).toBe('Archive');
  });
  it('returns null for local-only folders and missing mailboxes', () => {
    expect(destinationPath('starred', mailboxes)).toBeNull();
    expect(destinationPath('invoices', mailboxes)).toBeNull();
    expect(destinationPath('trash', [])).toBeNull();
    expect(destinationPath('trash', undefined)).toBeNull();
  });
});

describe('registerBaselines', () => {
  it('adds entries for imap messages only, once', () => {
    const msgs = [msg('imap-acc1-1'), msg('sent-1')];
    const s1 = registerBaselines(msgs, [account()], EMPTY_SYNC_STATE);
    expect(Object.keys(s1.baseline)).toEqual(['imap-acc1-1']);
    expect(registerBaselines(msgs, [account()], s1)).toBe(s1);
  });
});

describe('planServerSync', () => {
  const accs = [account()];
  const base = () => registerBaselines([msg('imap-acc1-1')], accs, EMPTY_SYNC_STATE);

  it('creates baselines without actions for unseen messages', () => {
    const plan = planServerSync([msg('imap-acc1-1')], accs, EMPTY_SYNC_STATE, resolver);
    expect(plan.batches).toEqual([]);
    expect(plan.state.baseline['imap-acc1-1']).toBeDefined();
  });

  it('plans a flags action for read + star changes', () => {
    const plan = planServerSync([msg('imap-acc1-1', {isRead: true, isStarred: true})], accs, base(), resolver);
    expect(plan.batches).toHaveLength(1);
    expect(plan.batches[0].path).toBe('INBOX');
    expect(plan.batches[0].items[0].action).toEqual({op: 'flags', uid: '1', seen: true, flagged: true});
  });

  it('plans a move to the mapped mailbox', () => {
    const plan = planServerSync([msg('imap-acc1-1', {folder: 'trash'})], accs, base(), resolver);
    expect(plan.batches[0].items[0].action).toEqual({op: 'move', uid: '1', dest: 'Trash'});
  });

  it('sends flags before the move of the same message', () => {
    const plan = planServerSync([msg('imap-acc1-1', {folder: 'archive', isRead: true})], accs, base(), resolver);
    expect(plan.batches[0].items.map((i) => i.kind)).toEqual(['flags', 'move']);
  });

  it('keeps local-only folder changes local', () => {
    const plan = planServerSync([msg('imap-acc1-1', {folder: 'invoices'})], accs, base(), resolver);
    expect(plan.batches).toEqual([]);
    expect(plan.state.baseline['imap-acc1-1'].folder).toBe('invoices');
  });

  it('defers moves while the destination is unknown', () => {
    const plan = planServerSync([msg('imap-acc1-1', {folder: 'trash'})], accs, base(), () => undefined);
    expect(plan.batches).toEqual([]);
    expect(plan.state.baseline['imap-acc1-1'].folder).toBe('inbox');
  });

  it('does not move into the mailbox the message is already in', () => {
    const s = registerBaselines([msg('imap-acc1-1', {folder: 'archive'})], accs, EMPTY_SYNC_STATE);
    const plan = planServerSync([msg('imap-acc1-1', {folder: 'inbox'})], accs, s, resolver);
    expect(plan.batches).toEqual([]);
  });

  it('groups by mailbox', () => {
    const trashId = messageIdFor('acc1', 'Trash', '9');
    const s = registerBaselines([msg('imap-acc1-1'), msg(trashId, {folder: 'trash'})], accs, EMPTY_SYNC_STATE);
    const plan = planServerSync(
      [msg('imap-acc1-1', {isRead: true}), msg(trashId, {folder: 'trash', isStarred: true})],
      accs,
      s,
      resolver
    );
    expect(plan.batches.map((b) => b.path).sort()).toEqual(['INBOX', 'Trash']);
  });

  it('keeps identical mailbox paths isolated across multiple accounts', () => {
    const accounts = [account({id: 'acc1'}), account({id: 'acc2'})];
    const messages = [msg('imap-acc1-1'), msg('imap-acc2-1')];
    const initial = registerBaselines(messages, accounts, EMPTY_SYNC_STATE);
    const plan = planServerSync(
      messages.map((message) => ({...message, isRead: true})),
      accounts,
      initial,
      resolver
    );

    expect(plan.batches).toHaveLength(2);
    expect(plan.batches.map((batch) => batch.accountId).sort()).toEqual(['acc1', 'acc2']);
    expect(plan.batches.every((batch) => batch.path === 'INBOX')).toBe(true);
    expect(plan.batches.every((batch) => batch.items[0].action.op === 'flags')).toBe(true);
  });

  it('ignores entries with unknown uid but tracks state', () => {
    const s = base();
    s.baseline['imap-acc1-1'] = {...s.baseline['imap-acc1-1'], uid: null};
    const plan = planServerSync([msg('imap-acc1-1', {isRead: true, folder: 'trash'})], accs, s, resolver);
    expect(plan.batches).toEqual([]);
    expect(plan.state.baseline['imap-acc1-1']).toMatchObject({isRead: true, folder: 'trash'});
  });

  it('drops baselines of vanished messages without intent (no server delete)', () => {
    const plan = planServerSync([], accs, base(), resolver);
    expect(plan.batches).toEqual([]);
    expect(plan.state.baseline).toEqual({});
  });

  it('plans a delete for explicit intents', () => {
    const s = addDeleteIntent(base(), 'imap-acc1-1');
    const plan = planServerSync([], accs, s, resolver);
    expect(plan.batches[0].items[0].action).toEqual({op: 'delete', uid: '1'});
    expect(plan.state.deleteIntents).toEqual(['imap-acc1-1']);
  });

  it('voids the intent when the message is back', () => {
    const s = addDeleteIntent(base(), 'imap-acc1-1');
    const plan = planServerSync([msg('imap-acc1-1')], accs, s, resolver);
    expect(plan.batches).toEqual([]);
    expect(plan.state.deleteIntents).toEqual([]);
  });

  it('ignores intents for unknown messages and removed accounts', () => {
    expect(addDeleteIntent(EMPTY_SYNC_STATE, 'x')).toBe(EMPTY_SYNC_STATE);
    const s = addDeleteIntent(base(), 'imap-acc1-1');
    expect(addDeleteIntent(s, 'imap-acc1-1')).toBe(s);
    const plan = planServerSync([], [], s, resolver);
    expect(plan.batches).toEqual([]);
  });
});

describe('applyBatchResults', () => {
  const accs = [account()];
  const setup = (over: Partial<MailMessage>, current = over) => {
    const s0 = registerBaselines([msg('imap-acc1-1')], accs, EMPTY_SYNC_STATE);
    const plan = planServerSync([msg('imap-acc1-1', current)], accs, s0, resolver);
    return {plan, batch: plan.batches[0]};
  };

  it('updates the baseline after a successful flag change', () => {
    const {plan, batch} = setup({isRead: true});
    const out = applyBatchResults(plan.state, batch, [{uid: '1', ok: true}], accs, new Set());
    expect(out.state.baseline['imap-acc1-1'].isRead).toBe(true);
  });

  it('leaves the difference pending when a call failed', () => {
    const {plan, batch} = setup({isRead: true});
    const out = applyBatchResults(plan.state, batch, [{uid: '1', ok: false, code: 'FAILED'}], accs, new Set());
    expect(out.state.baseline['imap-acc1-1'].isRead).toBe(false);
    const again = planServerSync([msg('imap-acc1-1', {isRead: true})], accs, out.state, resolver);
    expect(again.batches).toHaveLength(1);
  });

  it('handles missing results as pending', () => {
    const {plan, batch} = setup({isRead: true});
    const out = applyBatchResults(plan.state, batch, [], accs, new Set());
    expect(out.state.baseline['imap-acc1-1'].isRead).toBe(false);
  });

  it('stops retrying when the message no longer exists', () => {
    const {plan, batch} = setup({isRead: true});
    const out = applyBatchResults(plan.state, batch, [{uid: '1', ok: false, code: 'NOT_FOUND'}], accs, new Set());
    expect(out.state.baseline['imap-acc1-1']).toMatchObject({isRead: true, uid: null});
  });

  it('re-keys after a move with new uid', () => {
    const {plan, batch} = setup({folder: 'trash'});
    const out = applyBatchResults(plan.state, batch, [{uid: '1', ok: true, newUid: '55'}], accs, new Set(['imap-acc1-1']));
    const newId = messageIdFor('acc1', 'Trash', '55');
    expect(out.rekeyed).toEqual({'imap-acc1-1': newId});
    expect(out.state.baseline[newId]).toMatchObject({path: 'Trash', uid: '55', folder: 'trash'});
    expect(out.state.baseline['imap-acc1-1']).toBeUndefined();
  });

  it('removes the old copy when the new id already exists', () => {
    const {plan, batch} = setup({folder: 'trash'});
    const newId = messageIdFor('acc1', 'Trash', '55');
    const out = applyBatchResults(plan.state, batch, [{uid: '1', ok: true, newUid: '55'}], accs, new Set([newId]));
    expect(out.removeIds).toEqual(['imap-acc1-1']);
    expect(out.rekeyed).toEqual({});
  });

  it('without new uid: removes the local copy if the destination is synchronized', () => {
    const {plan, batch} = setup({folder: 'trash'});
    const out = applyBatchResults(plan.state, batch, [{uid: '1', ok: true}], accs, new Set());
    expect(out.removeIds).toEqual(['imap-acc1-1']);
  });

  it('without new uid: keeps the message when the destination is not synchronized', () => {
    const {plan, batch} = setup({folder: 'archive'});
    const out = applyBatchResults(plan.state, batch, [{uid: '1', ok: true}], accs, new Set());
    expect(out.removeIds).toEqual([]);
    expect(out.state.baseline['imap-acc1-1']).toMatchObject({path: 'Archive', uid: null, folder: 'archive'});
  });

  it('clears the baseline and intent after a delete', () => {
    const s = addDeleteIntent(registerBaselines([msg('imap-acc1-1')], accs, EMPTY_SYNC_STATE), 'imap-acc1-1');
    const plan = planServerSync([], accs, s, resolver);
    const out = applyBatchResults(plan.state, plan.batches[0], [{uid: '1', ok: true}], accs, new Set());
    expect(out.state).toEqual({baseline: {}, deleteIntents: []});
  });

  it('a failed delete keeps the intent', () => {
    const s = addDeleteIntent(registerBaselines([msg('imap-acc1-1')], accs, EMPTY_SYNC_STATE), 'imap-acc1-1');
    const plan = planServerSync([], accs, s, resolver);
    const out = applyBatchResults(plan.state, plan.batches[0], [{uid: '1', ok: false, code: 'FAILED'}], accs, new Set());
    expect(out.state.deleteIntents).toEqual(['imap-acc1-1']);
  });
});

describe('serverSorting sync', () => {
  it('stores category in registerBaselines', () => {
    const accs = [account()];
    const s = registerBaselines([msg('imap-acc1-1', {category: 'relevant'})], accs, EMPTY_SYNC_STATE);
    expect(s.baseline['imap-acc1-1'].category).toBe('relevant');
  });

  it('queues FokusMail keyword patch on category change', () => {
    const accs = [
      account({
        serverSorting: {
          keywordMode: 'fokusmail',
          moveOtherToFolder: false,
          otherFolderPath: 'Sonstiges',
        },
      }),
    ];
    const s0 = registerBaselines([msg('imap-acc1-1', {category: 'relevant'})], accs, EMPTY_SYNC_STATE);
    const plan = planServerSync([msg('imap-acc1-1', {category: 'other'})], accs, s0, resolver);
    expect(plan.batches).toHaveLength(1);
    expect(plan.batches[0].items[0]).toMatchObject({
      kind: 'flags',
      action: {
        op: 'flags',
        uid: '1',
        addKeywords: ['$fokusmail_other'],
        removeKeywords: ['$fokusmail_relevant'],
      },
      sent: {category: 'other'},
    });
    const out = applyBatchResults(plan.state, plan.batches[0], [{uid: '1', ok: true}], accs, new Set());
    expect(out.state.baseline['imap-acc1-1'].category).toBe('other');
  });

  it('queues Thunderbird label patch when thunderbird mode is enabled', () => {
    const accs = [
      account({
        serverSorting: {
          keywordMode: 'thunderbird',
          moveOtherToFolder: false,
          otherFolderPath: 'Sonstiges',
        },
      }),
    ];
    const s0 = registerBaselines([msg('imap-acc1-1', {category: 'other'})], accs, EMPTY_SYNC_STATE);
    const plan = planServerSync([msg('imap-acc1-1', {category: 'relevant'})], accs, s0, resolver);
    expect(plan.batches[0].items[0].action).toEqual({
      op: 'flags',
      uid: '1',
      addKeywords: ['$label1'],
      removeKeywords: ['$label5'],
    });
  });

  it('emits no keyword patch when keywordMode is off', () => {
    const accs = [
      account({
        serverSorting: {
          keywordMode: 'off',
          moveOtherToFolder: false,
          otherFolderPath: 'Sonstiges',
        },
      }),
    ];
    const s0 = registerBaselines([msg('imap-acc1-1', {category: 'relevant'})], accs, EMPTY_SYNC_STATE);
    const plan = planServerSync([msg('imap-acc1-1', {category: 'other'})], accs, s0, resolver);
    expect(plan.batches).toEqual([]);
  });

  it('moves inbox messages between INBOX and Sonstiges when moveOtherToFolder is enabled', () => {
    const otherBox: SyncMailbox = {
      path: 'Sonstiges',
      name: 'Sonstiges',
      role: 'other',
      target: 'inbox',
      enabled: true,
    };
    const accs = [
      account({
        mailboxes: [...mailboxes, otherBox],
        serverSorting: {
          keywordMode: 'fokusmail',
          moveOtherToFolder: true,
          otherFolderPath: 'Sonstiges',
        },
      }),
    ];

    const s0 = registerBaselines([msg('imap-acc1-1', {folder: 'inbox', category: 'relevant'})], accs, EMPTY_SYNC_STATE);
    const toOther = planServerSync([msg('imap-acc1-1', {folder: 'inbox', category: 'other'})], accs, s0, resolver);
    expect(toOther.batches[0].items.map((i) => i.kind)).toEqual(['flags', 'move']);
    expect(toOther.batches[0].items[1]).toMatchObject({
      kind: 'move',
      action: {op: 'move', uid: '1', dest: 'Sonstiges'},
      sent: {folder: 'inbox', dest: 'Sonstiges', category: 'other'},
    });

    const otherId = messageIdFor('acc1', 'Sonstiges', '10');
    const s1 = registerBaselines([msg(otherId, {folder: 'inbox', category: 'other'})], accs, EMPTY_SYNC_STATE);
    const backToInbox = planServerSync([msg(otherId, {folder: 'inbox', category: 'relevant'})], accs, s1, resolver);
    expect(backToInbox.batches[0].path).toBe('Sonstiges');
    expect(backToInbox.batches[0].items[1]).toMatchObject({
      kind: 'move',
      action: {op: 'move', uid: '10', dest: 'INBOX'},
      sent: {folder: 'inbox', dest: 'INBOX', category: 'relevant'},
    });
  });

  it('does not crash when moving with category if baseline entry has unknown category', () => {
    const accs = [
      account({
        serverSorting: {
          keywordMode: 'fokusmail',
          moveOtherToFolder: false,
          otherFolderPath: 'Sonstiges',
        },
      }),
    ];
    const s0 = registerBaselines([msg('imap-acc1-1', {category: 'relevant'})], accs, EMPTY_SYNC_STATE);
    delete s0.baseline['imap-acc1-1'].category;
    const plan = planServerSync([msg('imap-acc1-1', {category: 'other'})], accs, s0, resolver);
    expect(plan.batches).toEqual([]);
    expect(plan.state.baseline['imap-acc1-1'].category).toBe('other');
  });
});

describe('reconcileServerFlags', () => {
  const sortingAcc = (mode: 'fokusmail' | 'thunderbird' | 'off' = 'fokusmail') =>
    account({
      serverSorting: {
        keywordMode: mode,
        moveOtherToFolder: false,
        otherFolderPath: 'Sonstiges',
      },
    });

  it('returns inputs untouched when checkedUids is empty', () => {
    const msgs = [msg('imap-acc1-1')];
    const s = registerBaselines(msgs, [sortingAcc()], EMPTY_SYNC_STATE);
    const out = reconcileServerFlags({
      messages: msgs,
      state: s,
      account: sortingAcc(),
      mailboxPath: 'INBOX',
      checkedUids: [],
      serverStates: [],
    });
    expect(out.messages).toBe(msgs);
    expect(out.state).toBe(s);
    expect(out.updatedCount).toBe(0);
    expect(out.removedCount).toBe(0);
  });

  it('updates read, star, serverKeywords and category from server flags', () => {
    const acc = sortingAcc('thunderbird');
    const msgs = [msg('imap-acc1-1', {isRead: false, isStarred: false, category: 'relevant'})];
    const s = registerBaselines(msgs, [acc], EMPTY_SYNC_STATE);
    const out = reconcileServerFlags({
      messages: msgs,
      state: s,
      account: acc,
      mailboxPath: 'INBOX',
      checkedUids: ['1'],
      serverStates: [{uid: '1', isRead: true, isStarred: true, keywords: ['$label5']}],
    });
    expect(out.updatedCount).toBe(1);
    expect(out.removedCount).toBe(0);
    expect(out.messages[0]).toMatchObject({
      isRead: true,
      isStarred: true,
      category: 'other',
      smartCategory: 'other',
      categorySource: 'manual',
      categoryReason: 'Server-Markierung (Thunderbird)',
      serverKeywords: ['$label5'],
    });
    expect(out.state.baseline['imap-acc1-1']).toMatchObject({
      isRead: true,
      isStarred: true,
      category: 'other',
    });
  });

  it('removes messages missing from the server without creating delete intents', () => {
    const acc = sortingAcc();
    const msgs = [msg('imap-acc1-1'), msg('imap-acc1-2')];
    const s = registerBaselines(msgs, [acc], EMPTY_SYNC_STATE);
    const out = reconcileServerFlags({
      messages: msgs,
      state: s,
      account: acc,
      mailboxPath: 'INBOX',
      checkedUids: ['1', '2'],
      serverStates: [{uid: '2', isRead: false, isStarred: false, keywords: []}],
      removeMissing: true,
    });
    expect(out.removedCount).toBe(1);
    expect(out.removedIds).toEqual(['imap-acc1-1']);
    expect(out.messages.map((m) => m.id)).toEqual(['imap-acc1-2']);
    expect(out.state.baseline['imap-acc1-1']).toBeUndefined();
    expect(out.state.deleteIntents).toEqual([]);
  });

  it('keeps missing messages when removeMissing is false', () => {
    const acc = sortingAcc();
    const msgs = [msg('imap-acc1-1')];
    const s = registerBaselines(msgs, [acc], EMPTY_SYNC_STATE);
    const out = reconcileServerFlags({
      messages: msgs,
      state: s,
      account: acc,
      mailboxPath: 'INBOX',
      checkedUids: ['1'],
      serverStates: [],
      removeMissing: false,
    });
    expect(out.removedCount).toBe(0);
    expect(out.messages).toHaveLength(1);
  });

  it('skips messages with un-flushed local edits (conflict guard)', () => {
    const acc = sortingAcc();
    const serverInitial = [msg('imap-acc1-1', {isRead: false, isStarred: false, category: 'relevant'})];
    const s = registerBaselines(serverInitial, [acc], EMPTY_SYNC_STATE);
    const locallyEdited = [msg('imap-acc1-1', {isRead: true, isStarred: false, category: 'relevant'})];
    const out = reconcileServerFlags({
      messages: locallyEdited,
      state: s,
      account: acc,
      mailboxPath: 'INBOX',
      checkedUids: ['1'],
      serverStates: [{uid: '1', isRead: false, isStarred: true, keywords: ['$fokusmail_other']}],
    });
    expect(out.updatedCount).toBe(0);
    expect(out.removedCount).toBe(0);
    expect(out.messages[0]).toMatchObject({isRead: true, isStarred: false, category: 'relevant'});
  });

  it('preserves pending local folder and custom moves when a checked UID is absent remotely', () => {
    const acc = sortingAcc();
    const original = [
      msg('imap-acc1-1', {folder: 'inbox'}),
      msg('imap-acc1-2', {folder: 'inbox'}),
    ];
    const state = registerBaselines(original, [acc], EMPTY_SYNC_STATE);
    const locallyMoved = [
      {...original[0], folder: 'archive' as const},
      {...original[1], moveTo: {folder: 'inbox' as const, path: 'Projects/2026'}},
    ];

    const out = reconcileServerFlags({
      messages: locallyMoved,
      state,
      account: acc,
      mailboxPath: 'INBOX',
      checkedUids: ['1', '2'],
      serverStates: [],
      removeMissing: true,
    });

    expect(out.removedIds).toEqual([]);
    expect(out.messages).toEqual(locallyMoved);
    expect(out.state).toBe(state);
  });

  it('ignores messages from other mailboxes and unchecked UIDs', () => {
    const acc = sortingAcc();
    const trashId = messageIdFor('acc1', 'Trash', '1');
    const msgs = [
      msg('imap-acc1-1', {isRead: false}),
      msg('imap-acc1-2', {isRead: false}),
      msg(trashId, {folder: 'trash', isRead: false}),
    ];
    const s = registerBaselines(msgs, [acc], EMPTY_SYNC_STATE);
    const out = reconcileServerFlags({
      messages: msgs,
      state: s,
      account: acc,
      mailboxPath: 'INBOX',
      checkedUids: ['1'],
      serverStates: [{uid: '1', isRead: true, isStarred: false}],
    });
    expect(out.updatedCount).toBe(1);
    expect(out.removedCount).toBe(0);
    expect(out.messages.find((m) => m.id === 'imap-acc1-1')?.isRead).toBe(true);
    expect(out.messages.find((m) => m.id === 'imap-acc1-2')?.isRead).toBe(false);
    expect(out.messages.find((m) => m.id === trashId)?.isRead).toBe(false);
  });

  it('handles keyword-only changes without counting as user-visible update', () => {
    const acc = sortingAcc('fokusmail');
    const msgs = [msg('imap-acc1-1', {isRead: false, isStarred: false, category: 'relevant'})];
    const s = registerBaselines(msgs, [acc], EMPTY_SYNC_STATE);
    const out = reconcileServerFlags({
      messages: msgs,
      state: s,
      account: acc,
      mailboxPath: 'INBOX',
      checkedUids: ['1'],
      serverStates: [{uid: '1', isRead: false, isStarred: false, keywords: ['$fokusmail_other']}],
    });
    expect(out.updatedCount).toBe(1);
    expect(out.messages[0]).toMatchObject({
      category: 'other',
      categoryReason: 'Server-Markierung',
    });

    const out2 = reconcileServerFlags({
      messages: [msg('imap-acc1-1', {isRead: false, isStarred: false, category: 'relevant', serverKeywords: []})],
      state: s,
      account: acc,
      mailboxPath: 'INBOX',
      checkedUids: ['1'],
      serverStates: [{uid: '1', isRead: false, isStarred: false, keywords: ['custom_tag']}],
    });
    expect(out2.updatedCount).toBe(0);
    expect(out2.messages[0].serverKeywords).toEqual(['custom_tag']);
  });
});

describe('shouldAutoSyncOnOpen', () => {
  it('allows cold start and resume after cooldown', () => {
    expect(
      shouldAutoSyncOnOpen({
        vaultReady: true,
        enabledAccountCount: 1,
        isSyncing: false,
        online: true,
        lastAutoSyncAtMs: 0,
        nowMs: 1_000,
      })
    ).toBe(true);
    expect(
      shouldAutoSyncOnOpen({
        vaultReady: true,
        enabledAccountCount: 2,
        isSyncing: false,
        online: true,
        lastAutoSyncAtMs: 1_000,
        nowMs: 1_000 + AUTO_SYNC_OPEN_COOLDOWN_MS,
      })
    ).toBe(true);
  });

  it('blocks when vault not ready, no accounts, syncing, offline, or inside cooldown', () => {
    expect(
      shouldAutoSyncOnOpen({vaultReady: false, enabledAccountCount: 1, isSyncing: false, lastAutoSyncAtMs: 0})
    ).toBe(false);
    expect(
      shouldAutoSyncOnOpen({vaultReady: true, enabledAccountCount: 0, isSyncing: false, lastAutoSyncAtMs: 0})
    ).toBe(false);
    expect(
      shouldAutoSyncOnOpen({vaultReady: true, enabledAccountCount: 1, isSyncing: true, lastAutoSyncAtMs: 0})
    ).toBe(false);
    expect(
      shouldAutoSyncOnOpen({
        vaultReady: true,
        enabledAccountCount: 1,
        isSyncing: false,
        online: false,
        lastAutoSyncAtMs: 0,
      })
    ).toBe(false);
    expect(
      shouldAutoSyncOnOpen({
        vaultReady: true,
        enabledAccountCount: 1,
        isSyncing: false,
        online: true,
        lastAutoSyncAtMs: 10_000,
        nowMs: 10_000 + AUTO_SYNC_OPEN_COOLDOWN_MS - 1,
      })
    ).toBe(false);
  });
});

describe('server sync recovery', () => {
  it('replans offline local edits after the encrypted sync state is restored', () => {
    const accs = [account()];
    const originalMessages = [msg('imap-acc1-1', {isRead: false})];
    const initialState = registerBaselines(originalMessages, accs, EMPTY_SYNC_STATE);
    const editedMessages = [msg('imap-acc1-1', {isRead: true})];

    // The app persists this state before attempting network write-back.
    const pending = planServerSync(editedMessages, accs, initialState, resolver);
    const restoredState = JSON.parse(JSON.stringify(pending.state)) as SyncState;
    const afterRestart = planServerSync(editedMessages, accs, restoredState, resolver);

    expect(afterRestart.batches).toHaveLength(1);
    expect(afterRestart.batches[0]).toMatchObject({
      accountId: 'acc1',
      path: 'INBOX',
      items: [{kind: 'flags', action: {op: 'flags', uid: '1', seen: true}}],
    });
    expect(afterRestart.state.baseline['imap-acc1-1'].isRead).toBe(false);
  });
});
