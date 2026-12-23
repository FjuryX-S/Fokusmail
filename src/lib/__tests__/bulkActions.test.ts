import {describe, expect, it} from 'vitest';
import type {MailMessage} from '../../types/mail';
import {applyBulkAction, applyBulkMove, restoreMessages, type BulkAction} from '../bulkActions';

const msg = (id: string, over: Partial<MailMessage> = {}): MailMessage =>
  ({id, folder: 'inbox', category: 'relevant', isRead: false, isStarred: false, ...over}) as MailMessage;

describe('applyBulkAction', () => {
  it.each<[BulkAction, Partial<MailMessage>]>([
    ['read', {isRead: true}],
    ['unread', {isRead: false}],
    ['star', {isStarred: true}],
    ['unstar', {isStarred: false}],
    ['archive', {folder: 'archive', moveTo: undefined}],
    ['delete', {folder: 'trash', moveTo: undefined}],
    ['spam', {folder: 'spam', moveTo: undefined}],
    ['inbox', {folder: 'inbox', moveTo: undefined}],
    ['relevant', {category: 'relevant', categorySource: 'manual'}],
    ['other', {category: 'other', categoryReason: 'Mehrfachauswahl'}],
  ])('%s changes only the selected mails', (action, expected) => {
    const list = [msg('1', {moveTo: {path: 'Rechnungen', folder: 'archive'}}), msg('2')];
    const out = applyBulkAction(list, new Set(['1']), action);
    expect(out[0]).toMatchObject(expected);
    if (['archive', 'delete', 'spam', 'inbox'].includes(action)) {
      expect(out[0].moveTo).toBeUndefined();
    }
    expect(out[1]).toBe(list[1]);
  });
});

describe('applyBulkMove', () => {
  it('moves selected mails into a custom server mailbox with moveTo target', () => {
    const list = [msg('1'), msg('2')];
    const out = applyBulkMove(list, new Set(['1']), {
      kind: 'mailbox',
      path: 'Arbeit/Kunden',
      folder: 'archive',
      label: 'Kunden',
    });
    expect(out[0]).toMatchObject({
      folder: 'archive',
      moveTo: {path: 'Arbeit/Kunden', folder: 'archive'},
      snoozedUntil: undefined,
    });
    expect(out[1]).toBe(list[1]);
  });

  it('clears moveTo when moving back to a standard folder or inbox category', () => {
    const filed = msg('1', {folder: 'archive', moveTo: {path: 'Rechnungen', folder: 'archive'}});
    const toInbox = applyBulkMove([filed], new Set(['1']), {
      kind: 'folder',
      folder: 'inbox',
      label: 'Posteingang',
    });
    expect(toInbox[0].folder).toBe('inbox');
    expect(toInbox[0].moveTo).toBeUndefined();

    const toOther = applyBulkMove([filed], new Set(['1']), {
      kind: 'category',
      category: 'other',
      label: 'Sonstiges',
    });
    expect(toOther[0]).toMatchObject({
      folder: 'inbox',
      category: 'other',
      smartCategory: 'other',
      categorySource: 'manual',
    });
    expect(toOther[0].moveTo).toBeUndefined();
  });
});

describe('restoreMessages', () => {
  it('restores remembered mails only', () => {
    const before = [msg('1')];
    const current = [msg('1', {folder: 'trash'}), msg('2', {isRead: true})];
    const out = restoreMessages(current, before);
    expect(out[0]).toBe(before[0]);
    expect(out[1]).toBe(current[1]);
  });
});
