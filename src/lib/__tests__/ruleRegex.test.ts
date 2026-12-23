import {describe, expect, it} from 'vitest';
import {classifyMessage} from '../categorizer';
import {detectRuleConflicts} from '../learning';
import {
  compileRuleRegex,
  isSafeRegexPattern,
  REGEX_PRESETS,
  testRulePattern,
  wildcardToRegex,
} from '../ruleRegex';
import type {SortingRule} from '../../types/mail';

describe('ruleRegex', () => {
  it('compiles all curated presets safely and matches their example strings', () => {
    expect(REGEX_PRESETS.length).toBeGreaterThanOrEqual(18);
    for (const preset of REGEX_PRESETS) {
      const compiled = compileRuleRegex(preset.pattern, {caseSensitive: preset.caseSensitive});
      expect(compiled.error, preset.id).toBeNull();
      expect(compiled.regex, preset.id).not.toBeNull();
      expect(compiled.regex?.test(preset.exampleMatch), `${preset.id} -> ${preset.exampleMatch}`).toBe(true);
    }
  });

  it('supports /pattern/flags literal syntax and strips stateful flags', () => {
    const compiled = compileRuleRegex('/^\\[GitHub\\]/gim');
    expect(compiled.error).toBeNull();
    expect(compiled.flags).toBe('im');
    expect(compiled.regex?.test('[GitHub] PR #12')).toBe(true);
    expect(compiled.regex?.test('[github] pr #12')).toBe(true);
    expect(compiled.regex?.test('Hello [GitHub]')).toBe(false);
  });

  it('rejects ReDoS-prone nested and adjacent quantifiers', () => {
    expect(isSafeRegexPattern('(a+)+').safe).toBe(false);
    expect(isSafeRegexPattern('(\\w*)*').safe).toBe(false);
    expect(isSafeRegexPattern('([a-z]+)+$').safe).toBe(false);
    expect(isSafeRegexPattern('a++').safe).toBe(false);
    expect(compileRuleRegex('(a+)+').error).toMatch(/Sicherheitsgründen/);
  });

  it('handles wildcards safely including regex metacharacters', () => {
    const rx = wildcardToRegex('noreply+tag@*.shop');
    expect(rx.error).toBeNull();
    expect(testRulePattern('wildcard', 'noreply+tag@*.shop', 'noreply+tag@mein.shop')).toBe(true);
    expect(testRulePattern('wildcard', 'noreply+tag@*.shop', 'noreplyXtag@mein.shop')).toBe(false);
    expect(testRulePattern('wildcard', 'RE: ???', 'RE: 123')).toBe(true);
    expect(testRulePattern('wildcard', 'RE: ???', 'RE: 1234')).toBe(false);
  });

  it('evaluates new operators and fields inside classifyMessage', () => {
    const baseMail = {
      fromEmail: 'dispatch@mein-shop.de',
      fromName: 'DHL Paketservice',
      subject: '[Bestellung] Rechnung #2026-42',
      body: 'Ihr Paket wurde versandt.',
      rawHeaders: 'List-Id: tracking.example.org\r\nX-Priority: 3',
      listUnsubscribeUrl: 'https://example.org/unsub',
      attachments: [{name: 'Rechnung_2026-42.pdf', mimeType: 'application/pdf'}],
    };

    const makeRule = (rule: Partial<SortingRule>): SortingRule => ({
      id: 'r1',
      matchType: 'keyword',
      pattern: 'test',
      targetCategory: 'relevant',
      createdAt: '2026-01-01T00:00:00Z',
      hitCount: 0,
      enabled: true,
      ...rule,
    });

    expect(
      classifyMessage(baseMail, [
        makeRule({
          conditions: [
            {id: 'c1', field: 'subject', operator: 'matchesRegex', value: '^\\[Bestellung\\].*#\\d{4}-\\d+$'},
          ],
          actions: {smartCategory: 'orders'},
        }),
      ]).smartCategory
    ).toBe('orders');

    expect(
      classifyMessage(baseMail, [
        makeRule({
          conditions: [
            {id: 'c1', field: 'senderName', operator: 'matchesRegex', value: '\\b(DHL|Hermes|DPD)\\b'},
          ],
          actions: {smartCategory: 'orders'},
        }),
      ]).smartCategory
    ).toBe('orders');

    expect(
      classifyMessage(baseMail, [
        makeRule({
          conditions: [
            {id: 'c1', field: 'header', operator: 'matchesRegex', value: '^list-id:\\s*tracking'},
          ],
          actions: {smartCategory: 'notifications'},
        }),
      ]).smartCategory
    ).toBe('notifications');

    expect(
      classifyMessage(baseMail, [
        makeRule({
          conditions: [
            {id: 'c1', field: 'domain', operator: 'endsWith', value: '-shop.de'},
            {id: 'c2', field: 'subject', operator: 'notContains', value: 'storniert'},
          ],
          actions: {smartCategory: 'orders'},
        }),
      ]).smartCategory
    ).toBe('orders');

    expect(
      classifyMessage(baseMail, [
        makeRule({
          conditions: [
            {id: 'c1', field: 'subject', operator: 'matchesRegex', value: 'rechnung', caseSensitive: true},
          ],
          actions: {smartCategory: 'priority'},
        }),
      ]).source
    ).toBe('smart');

    expect(
      classifyMessage(baseMail, [
        makeRule({
          conditions: [
            {id: 'c1', field: 'listUnsubscribe', operator: 'isTrue', value: 'true'},
          ],
          actions: {smartCategory: 'newsletter'},
        }),
      ]).smartCategory
    ).toBe('newsletter');

    expect(
      classifyMessage({...baseMail, listUnsubscribeUrl: undefined}, [
        makeRule({
          conditions: [
            {id: 'c1', field: 'listUnsubscribe', operator: 'isFalse', value: 'false'},
          ],
          actions: {smartCategory: 'priority'},
        }),
      ]).smartCategory
    ).toBe('priority');

    expect(
      classifyMessage(baseMail, [
        makeRule({
          conditions: [
            {id: 'c1', field: 'attachmentType', operator: 'matchesRegex', value: 'rechnung.*\\.pdf$'},
          ],
          actions: {smartCategory: 'orders'},
        }),
      ]).smartCategory
    ).toBe('orders');

    expect(
      classifyMessage(baseMail, [
        makeRule({
          conditions: [
            {id: 'c1', field: 'domain', operator: 'notMatchesRegex', value: 'bad\\.example'},
          ],
          actions: {smartCategory: 'priority'},
        }),
      ]).smartCategory
    ).toBe('priority');
  });

  it('does not report false conflicts for negated or regex rules on the same field', () => {
    const a: SortingRule = {
      id: 'a',
      matchType: 'domain',
      pattern: 'example.com',
      targetCategory: 'relevant',
      createdAt: '2026-01-01T00:00:00Z',
      hitCount: 0,
      conditions: [{id: 'c1', field: 'domain', operator: 'equals', value: 'example.com'}],
    };
    const b: SortingRule = {
      id: 'b',
      matchType: 'domain',
      pattern: 'example.com',
      targetCategory: 'other',
      createdAt: '2026-01-01T00:00:00Z',
      hitCount: 0,
      conditions: [{id: 'c2', field: 'domain', operator: 'notEquals', value: 'example.com'}],
    };
    expect(detectRuleConflicts([a, b])).toEqual([]);
  });
});
