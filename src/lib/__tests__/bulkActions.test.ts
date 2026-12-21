import {describe, expect, it} from 'vitest';
import type {MailMessage} from '../../types/mail';
import {applyBulkAction, restoreMessages, type BulkAction} from '../bulkActions';

const msg = (id: string, over: Partial<MailMessage> = {}): MailMessage =>
  ({id, folder: 'inbox', category: 'relevant', isRead: false, isStarred: false, ...over}) as MailMessage;

describe('applyBulkAction', () => {
  it.each<[BulkAction, Partial<MailMessage>]>([
    ['read', {isRead: true}],
    ['unread', {isRead: false}],
    ['star', {isStarred: true}],
    ['unstar', {isStarred: false}],
    ['archive', {folder: 'archive'}],
    ['delete', {folder: 'trash'}],
    ['spam', {folder: 'spam'}],
    ['inbox', {folder: 'inbox'}],
    ['relevant', {category: 'relevant', categorySource: 'manual'}],
    ['other', {category: 'other', categoryReason: 'Mehrfachauswahl'}],
  ])('%s changes only the selected mails', (action, expected) => {
    const list = [msg('1'), msg('2')];
    const out = applyBulkAction(list, new Set(['1']), action);
    expect(out[0]).toMatchObject(expected);
    expect(out[1]).toBe(list[1]);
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
