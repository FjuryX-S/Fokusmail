import {describe, expect, it} from 'vitest';
import type {MailMessage, SortingRule} from '../../types/mail';
import {applyRulesToMessages} from '../categorizer';
import {countMovedMessages, deriveSenderRules} from '../learnedFilters';

const msg = (id: string, over: Partial<MailMessage> = {}): MailMessage =>
  ({
    id,
    accountId: 'a',
    fromName: 'Shop',
    fromEmail: 'news@shop.de',
    toEmail: 'me@x.de',
    subject: 'Hallo',
    body: 'Text',
    folder: 'inbox',
    category: 'relevant',
    categorySource: 'smart',
    categoryReason: '',
    categoryScore: 0,
    isRead: false,
    isStarred: false,
    attachments: [],
    ...over,
  }) as MailMessage;

const moved = (id: string, over: Partial<MailMessage> = {}) =>
  msg(id, {category: 'other', categorySource: 'manual', categoryReason: 'Manuell verschoben', ...over});

describe('deriveSenderRules', () => {
  it('creates a rule that moves the other mails of the sender too', () => {
    const list = [moved('1'), msg('2'), msg('3', {fromEmail: 'friend@x.de'})];
    const learned = deriveSenderRules(list, [], 1000);
    expect(learned).toMatchObject({added: 1, conflicts: 0});
    const out = applyRulesToMessages(list, learned.rules, 'balanced', []);
    expect(out.messages[1].category).toBe('other');
    expect(countMovedMessages(list, out.messages)).toBeGreaterThanOrEqual(1);
  });

  it('ignores server-derived and automatic classifications', () => {
    const list = [moved('1', {categoryReason: 'Server-Ordner „Sonstiges“'}), msg('2')];
    expect(deriveSenderRules(list, []).added).toBe(0);
  });

  it('skips sent mails and empty senders', () => {
    const list = [moved('1', {folder: 'sent'}), moved('2', {fromEmail: ' '})];
    expect(deriveSenderRules(list, []).added).toBe(0);
  });

  it('skips senders moved to both sides', () => {
    const list = [moved('1'), moved('2', {category: 'relevant'})];
    expect(deriveSenderRules(list, [])).toMatchObject({added: 0, conflicts: 1});
  });

  it('keeps matching rules and replaces contradicting ones', () => {
    const first = deriveSenderRules([moved('1')], [], 1).rules;
    expect(deriveSenderRules([moved('1')], first).added).toBe(0);
    const changed = deriveSenderRules([moved('1', {category: 'relevant'})], first, 2);
    expect(changed.rules).toHaveLength(1);
    expect((changed.rules[0] as SortingRule).targetCategory).toBe('relevant');
  });
});

describe('countMovedMessages', () => {
  it('counts tab and folder changes only', () => {
    const before = [msg('1'), msg('2'), msg('3')];
    const after = [msg('1', {isRead: true}), msg('2', {folder: 'archive'}), msg('3', {category: 'other'}), msg('4')];
    expect(countMovedMessages(before, after)).toBe(2);
  });
});
