import {describe, expect, it} from 'vitest';
import type {MailAccount, MailFolder, MailMessage, SyncMailbox} from '../../types/mail';
import {messageIdFor} from '../mailboxes';
import {
  EMPTY_SYNC_STATE,
  addDeleteIntent,
  applyBatchResults,
  destinationPath,
  locateMessage,
  planServerSync,
  registerBaselines,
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

