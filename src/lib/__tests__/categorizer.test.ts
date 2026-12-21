import {describe, expect, it} from 'vitest';
import {
  applyRulesToMessages,
  classifyMessage,
  getSenderDomain,
  SMART_CATEGORY_LABELS,
  smartToPrimaryCategory,
} from '../categorizer';
import type {SmartCategory, SortingRule} from '../../types/mail';

const baseInput = {
  fromEmail: 'someone@example.com',
  fromName: 'Someone',
  subject: 'Hallo',
  body: 'Ein kurzer Text.',
};

const rule = (over: Partial<SortingRule>): SortingRule => ({
  id: 'r1',
  matchType: 'sender',
  pattern: 'someone@example.com',
  targetCategory: 'relevant',
  createdAt: '2026-01-01T00:00:00.000Z',
  hitCount: 0,
  ...over,
});

describe('getSenderDomain', () => {
  it.each([
    ['max@Example.COM', 'example.com'],
    ['  max@example.com  ', 'example.com'],
    ['kein-at', ''],
    ['a@b@c', ''],
    ['', ''],
  ])('%j -> %j', (mail, domain) => {
    expect(getSenderDomain(mail)).toBe(domain);
  });
});

describe('smartToPrimaryCategory', () => {
  it.each(['newsletter', 'other', 'notifications'] as SmartCategory[])('%s -> other', (c) => {
    expect(smartToPrimaryCategory(c)).toBe('other');
  });

  it('alle übrigen Kategorien gelten als relevant', () => {
    const rest = (Object.keys(SMART_CATEGORY_LABELS) as SmartCategory[]).filter(
      (c) => !['newsletter', 'other', 'notifications'].includes(c)
    );
    expect(rest.length).toBeGreaterThan(0);
    for (const c of rest) expect(smartToPrimaryCategory(c)).toBe('relevant');
  });
});

describe('classifyMessage', () => {
  it('gibt ein vollständiges Ergebnis zurück', () => {
    const r = classifyMessage(baseInput, []);
    expect(['relevant', 'other']).toContain(r.category);
    expect(r.source).toBe('smart');
    expect(typeof r.score).toBe('number');
    expect(Array.isArray(r.factors)).toBe(true);
  });

  it('Benutzerregeln haben Vorrang vor der Smart-Bewertung', () => {
    const r = classifyMessage(
      {...baseInput, hasUnsubscribeHeader: true},
      [rule({targetCategory: 'relevant'})]
    );
    expect(r.source).toBe('rule');
    expect(r.matchedRuleId).toBe('r1');
    expect(r.category).toBe('relevant');
  });

  it('Domain-Regel greift für andere Absender derselben Domain', () => {
    const r = classifyMessage(
      {...baseInput, fromEmail: 'other@example.com'},
      [rule({matchType: 'domain', pattern: 'example.com', targetCategory: 'other'})]
    );
    expect(r.source).toBe('rule');
    expect(r.category).toBe('other');
  });

  it('Regel für anderen Absender greift nicht', () => {
    const r = classifyMessage(baseInput, [rule({pattern: 'jemand-anders@example.com'})]);
    expect(r.source).toBe('smart');
  });

  it('deaktivierte Regeln werden ignoriert', () => {
    const r = classifyMessage(baseInput, [rule({enabled: false})]);
    expect(r.source).toBe('smart');
  });

  it('Sensibilität "all_relevant" stuft alles als relevant ein', () => {
    const r = classifyMessage(
      {...baseInput, subject: 'Newsletter Angebote', body: 'Jetzt abbestellen', hasUnsubscribeHeader: true},
      [],
      'all_relevant'
    );
    expect(r.category).toBe('relevant');
  });

  it('Newsletter mit Abmelde-Header landet bei "balanced" in Sonstiges', () => {
    const r = classifyMessage(
      {
        ...baseInput,
        fromEmail: 'news@shop.example.com',
        subject: 'Unsere Angebote der Woche',
        body: 'Jetzt 20% Rabatt! Newsletter abbestellen',
        hasUnsubscribeHeader: true,
      },
      []
    );
    expect(r.category).toBe('other');
  });

  it('"strict" ist nie großzügiger als "balanced"', () => {
    const input = {...baseInput, subject: 'Rechnung', body: 'Bitte um Antwort bis morgen?', isReplyThread: true};
    const balanced = classifyMessage(input, [], 'balanced');
    const strict = classifyMessage(input, [], 'strict');
    if (strict.category === 'relevant') expect(balanced.category).toBe('relevant');
  });

  describe('Absenderprofile (disposition)', () => {
    const profile = (disposition: string, extra: Record<string, unknown> = {}) =>
      [{email: 'Someone@Example.com', disposition, isVip: false, ...extra} as never];

    it('VIP -> priority, auch bei "strict"', () => {
      const r = classifyMessage({...baseInput, hasUnsubscribeHeader: true}, [], 'strict', profile('vip'));
      expect(r.category).toBe('relevant');
      expect(r.smartCategory).toBe('priority');
      expect(r.source).toBe('rule');
      expect(r.score).toBe(100);
    });

    it('VIP erhöht die Dringlichkeit bei dringenden Mails', () => {
      const calm = classifyMessage(baseInput, [], 'balanced', profile('vip'));
      const urgent = classifyMessage(
        {...baseInput, subject: 'Dringend: bitte sofort antworten'},
        [],
        'balanced',
        profile('vip')
      );
      expect(urgent.urgency).toBeGreaterThanOrEqual(calm.urgency);
    });

    it('blockierte Absender landen im Spam-Ordner', () => {
      const r = classifyMessage(baseInput, [], 'balanced', profile('blocked'));
      expect(r.category).toBe('other');
      expect(r.appliedActions).toEqual({targetFolder: 'spam', markRead: true});
    });

    it('archive-Absender werden automatisch archiviert', () => {
      const r = classifyMessage(baseInput, [], 'balanced', profile('archive'));
      expect(r.appliedActions).toEqual({archive: true});
      expect(r.category).toBe('other');
    });

    it.each([
      ['newsletter', 'other'],
      ['notifications', 'other'],
      ['other', 'other'],
      ['relevant', 'relevant'],
    ])('disposition %s -> %s', (disp, expected) => {
      const r = classifyMessage(baseInput, [], 'balanced', profile(disp));
      expect(r.category).toBe(expected);
      expect(r.source).toBe('rule');
    });

    it('disposition "default" fällt auf die Smart-Bewertung zurück', () => {
      expect(classifyMessage(baseInput, [], 'balanced', profile('default')).source).toBe('smart');
    });

    it('Benutzerregeln stehen vor Absenderprofilen', () => {
      const r = classifyMessage(baseInput, [rule({targetCategory: 'other'})], 'balanced', profile('vip'));
      expect(r.matchedRuleId).toBe('r1');
      expect(r.category).toBe('other');
    });
  });

  describe('erweiterte Regelbedingungen', () => {
    const cond = (field: string, operator: string, value = '') => ({id: 'c', field, operator, value}) as never;
    const ruleWith = (conditions: unknown[], over: Partial<SortingRule> = {}) =>
      rule({conditions: conditions as never, targetCategory: 'other', ...over});
    const matches = (r: SortingRule, input: Record<string, unknown> = {}, profiles: never[] = []) =>
      classifyMessage({...baseInput, ...input}, [r], 'balanced', profiles).source === 'rule';

    it.each([
      [cond('sender', 'equals', 'someone@example.com'), true],
      [cond('sender', 'equals', 'someone'), false],
      [cond('sender', 'startsWith', 'some'), true],
      [cond('sender', 'startsWith', 'example'), false],
      [cond('sender', 'contains', 'one@ex'), true],
      [cond('sender', 'contains', ''), false],
      [cond('domain', 'equals', 'example.com'), true],
      [cond('domain', 'equals', '@example.com'), true],
      [cond('domain', 'contains', 'xample'), true],
      [cond('domain', 'equals', 'other.com'), false],
      [cond('subject', 'contains', 'HALLO'), true],
      [cond('subject', 'contains', 'tschüss'), false],
      [cond('body', 'contains', 'kurzer'), true],
      [cond('keyword', 'contains', 'hallo'), true],
      [cond('keyword', 'contains', 'text'), true],
      [cond('recipient', 'contains', 'ich@'), false],
      [cond('hasAttachment', 'isTrue'), false],
      [cond('attachmentType', 'contains', 'pdf'), false],
      [cond('isNewsletter', 'isTrue'), false],
      [cond('isVip', 'isTrue'), false],
      [cond('unbekannt', 'contains', 'x'), false],
    ])('Bedingung %j -> %s', (c, expected) => {
      expect(matches(ruleWith([c]))).toBe(expected);
    });

    it('Empfänger-Bedingung nutzt toEmail', () => {
      expect(matches(ruleWith([cond('recipient', 'contains', 'ich@')]), {toEmail: 'Ich@Mail.de'})).toBe(true);
    });

    it('Anhang-Bedingungen prüfen Namen und MIME-Typ', () => {
      const attachments = [{name: 'Rechnung.PDF', mimeType: 'application/pdf'}];
      expect(matches(ruleWith([cond('hasAttachment', 'isTrue')]), {attachments})).toBe(true);
      expect(matches(ruleWith([cond('attachmentType', 'contains', '.pdf')]), {attachments})).toBe(true);
      expect(matches(ruleWith([cond('attachmentType', 'contains', 'zip')]), {attachments})).toBe(false);
    });

    it('Newsletter-Bedingung erkennt Header und typische Absender', () => {
      const r = ruleWith([cond('isNewsletter', 'isTrue')]);
      expect(matches(r, {hasUnsubscribeHeader: true})).toBe(true);
      expect(matches(r, {fromEmail: 'newsletter@shop.de'})).toBe(true);
    });

    it('VIP-Bedingung nutzt das Absenderprofil', () => {
      const r = ruleWith([cond('isVip', 'isTrue')]);
      expect(matches(r, {}, [{email: 'someone@example.com', isVip: true, disposition: 'default'} as never])).toBe(true);
    });

    it('matchMode "all" verlangt alle, "any" mindestens eine Bedingung', () => {
      const yes = cond('subject', 'contains', 'hallo');
      const no = cond('subject', 'contains', 'xyz');
      expect(matches(ruleWith([yes, no], {matchMode: 'all'}))).toBe(false);
      expect(matches(ruleWith([yes, yes], {matchMode: 'all'}))).toBe(true);
      expect(matches(ruleWith([yes, no], {matchMode: 'any'}))).toBe(true);
      expect(matches(ruleWith([no, no], {matchMode: 'any'}))).toBe(false);
    });

    it('Regelaktionen und smartCategory werden übernommen', () => {
      const r = classifyMessage(
        baseInput,
        [ruleWith([cond('sender', 'contains', 'someone')], {actions: {smartCategory: 'newsletter', markRead: true}})],
      );
      expect(r.smartCategory).toBe('newsletter');
      expect(r.appliedActions).toEqual({smartCategory: 'newsletter', markRead: true});
    });

    it('Legacy-Keyword-Regel durchsucht Betreff und Text', () => {
      const r = rule({matchType: 'keyword', pattern: 'kurzer'});
      expect(classifyMessage(baseInput, [r]).source).toBe('rule');
    });
  });

  it('verarbeitet leere Felder ohne Fehler', () => {
    expect(() => classifyMessage({fromEmail: '', fromName: '', subject: '', body: ''}, [])).not.toThrow();
  });
});

describe('applyRulesToMessages', () => {
  const msg = (over: Record<string, unknown> = {}) =>
    ({
      id: 'm1',
      folder: 'inbox',
      fromEmail: 'someone@example.com',
      fromName: 'Someone',
      subject: 'Hallo',
      body: 'Text',
      isRead: false,
      isStarred: false,
      ...over,
    }) as never as Parameters<typeof applyRulesToMessages>[0][number];

  it('liefert für leere Eingaben leere Listen', () => {
    expect(applyRulesToMessages([], [], 'balanced')).toEqual({messages: [], rules: []});
  });

  it('zählt Regeltreffer und setzt Kategorie-Metadaten', () => {
    const {messages, rules} = applyRulesToMessages(
      [msg({id: 'a'}), msg({id: 'b'}), msg({id: 'c', fromEmail: 'x@y.de'})],
      [rule({targetCategory: 'other'})],
      'balanced'
    );
    expect(rules[0].hitCount).toBe(2);
    expect(messages[0].category).toBe('other');
    expect(messages[0].categorySource).toBe('rule');
    expect(messages[2].categorySource).toBe('smart');
  });

  it('setzt hitCount ohne Treffer auf 0 zurück', () => {
    const {rules} = applyRulesToMessages([msg()], [rule({pattern: 'nobody@x.de', hitCount: 5})], 'balanced');
    expect(rules[0].hitCount).toBe(0);
  });

  it('lässt gesendete Mails und Entwürfe unverändert', () => {
    const sent = msg({folder: 'sent'});
    const draft = msg({folder: 'drafts'});
    const {messages} = applyRulesToMessages([sent, draft], [rule({})], 'balanced');
    expect(messages[0]).toBe(sent);
    expect(messages[1]).toBe(draft);
  });

  it('respektiert manuelle Kategorien, solange keine Regel greift', () => {
    const manual = msg({categorySource: 'manual', category: 'relevant'});
    const {messages} = applyRulesToMessages([manual], [], 'balanced');
    expect(messages[0].categorySource).toBe('manual');
    expect(messages[0].category).toBe('relevant');
  });

  it('Regel überschreibt manuelle Kategorie', () => {
    const manual = msg({categorySource: 'manual', category: 'relevant'});
    const {messages} = applyRulesToMessages([manual], [rule({targetCategory: 'other'})], 'balanced');
    expect(messages[0].categorySource).toBe('rule');
    expect(messages[0].category).toBe('other');
  });

  it('wendet Ordner-Aktionen nur mit applyFolderActions an', () => {
    const actions = {targetFolder: 'spam' as const, markRead: true, markStarred: true, label: 'Wichtig'};
    const r = rule({actions});
    const without = applyRulesToMessages([msg()], [r], 'balanced').messages[0];
    expect(without.folder).toBe('inbox');
    expect(without.isRead).toBe(false);

    const withActions = applyRulesToMessages([msg()], [r], 'balanced', [], {applyFolderActions: true}).messages[0];
    expect(withActions.folder).toBe('spam');
    expect(withActions.isRead).toBe(true);
    expect(withActions.isStarred).toBe(true);
    expect(withActions.labels).toEqual(['Wichtig']);
  });

  it('archiviert nur Mails aus dem Posteingang', () => {
    const r = rule({actions: {archive: true}});
    const opts = {applyFolderActions: true};
    expect(applyRulesToMessages([msg()], [r], 'balanced', [], opts).messages[0].folder).toBe('archive');
    expect(applyRulesToMessages([msg({folder: 'trash'})], [r], 'balanced', [], opts).messages[0].folder).toBe('trash');
  });

  it('fügt Labels nicht doppelt hinzu', () => {
    const r = rule({actions: {label: 'Wichtig'}});
    const {messages} = applyRulesToMessages([msg({labels: ['Wichtig']})], [r], 'balanced', [], {
      applyFolderActions: true,
    });
    expect(messages[0].labels).toEqual(['Wichtig']);
  });

  it('beantwortete Mails brauchen keine Antwort mehr', () => {
    const {messages} = applyRulesToMessages([msg({hasReplied: true})], [], 'all_relevant');
    expect(messages[0].needsReply).toBe(false);
  });
});
