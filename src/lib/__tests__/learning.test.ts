import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  applyDispositionToProfile,
  detectPendingFollowUps,
  detectRuleConflicts,
  formatDomainHint,
  generateLearningSuggestions,
  upsertSenderProfile,
} from '../learning';
import type {LearningSuggestion, MailMessage, SenderProfile, SortingRule} from '../../types/mail';

const NOW = new Date('2026-06-17T12:00:00.000Z');
const DAY = 86_400_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

const profile = (over: Partial<SenderProfile> = {}): SenderProfile => ({
  email: 'a@example.com',
  displayName: 'A',
  disposition: 'default',
  isVip: false,
  isBlocked: false,
  repliedCount: 0,
  archivedCount: 0,
  deletedUnreadCount: 0,
  spamCount: 0,
  openedCount: 0,
  lastInteractionAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

const rule = (over: Partial<SortingRule> = {}): SortingRule => ({
  id: 'r',
  matchType: 'sender',
  pattern: 'a@example.com',
  targetCategory: 'relevant',
  createdAt: '2026-01-01T00:00:00.000Z',
  hitCount: 0,
  ...over,
});

describe('upsertSenderProfile', () => {
  it('legt ein neues Profil vorn an (E-Mail klein und getrimmt)', () => {
    const existing = profile({email: 'x@y.de'});
    const out = upsertSenderProfile([existing], '  NEW@Example.com ', 'Neu', (p) => ({...p, openedCount: 1}));
    expect(out).toHaveLength(2);
    expect(out[0].email).toBe('new@example.com');
    expect(out[0].displayName).toBe('Neu');
    expect(out[0].openedCount).toBe(1);
    expect(out[0].disposition).toBe('default');
    expect(out[1]).toBe(existing);
  });

  it('nutzt die E-Mail als Namen, wenn keiner angegeben ist', () => {
    const out = upsertSenderProfile([], 'a@b.de', '', (p) => p);
    expect(out[0].displayName).toBe('a@b.de');
  });

  it('aktualisiert ein bestehendes Profil ohne das Original zu verändern', () => {
    const original = profile({email: 'a@example.com', displayName: 'Alt', openedCount: 2});
    const list = [original];
    const out = upsertSenderProfile(list, 'A@EXAMPLE.COM', 'Neu', (p) => ({...p, openedCount: p.openedCount + 1}));
    expect(out).toHaveLength(1);
    expect(out[0].openedCount).toBe(3);
    expect(out[0].displayName).toBe('Neu');
    expect(out[0].lastInteractionAt).toBe(NOW.toISOString());
    expect(list[0]).toBe(original);
    expect(original.openedCount).toBe(2);
  });

  it('behält den alten Namen, wenn kein neuer übergeben wird', () => {
    const out = upsertSenderProfile([profile({displayName: 'Alt'})], 'a@example.com', '', (p) => p);
    expect(out[0].displayName).toBe('Alt');
  });
});

describe('applyDispositionToProfile', () => {
  it('VIP setzt isVip', () => {
    const out = applyDispositionToProfile([], 'a@b.de', 'A', 'vip');
    expect(out[0]).toMatchObject({disposition: 'vip', isVip: true, isBlocked: false});
  });

  it('blocked entfernt VIP und setzt isBlocked', () => {
    const out = applyDispositionToProfile([profile({isVip: true})], 'a@example.com', 'A', 'blocked');
    expect(out[0]).toMatchObject({disposition: 'blocked', isVip: false, isBlocked: true});
  });

  it('andere Dispositionen behalten den VIP-Status und heben Blockierung auf', () => {
    const out = applyDispositionToProfile(
      [profile({isVip: true, isBlocked: true, disposition: 'blocked'})],
      'a@example.com',
      'A',
      'newsletter'
    );
    expect(out[0]).toMatchObject({disposition: 'newsletter', isVip: true, isBlocked: false});
  });

  it('übernimmt folderOverride und setzt es sonst zurück', () => {
    const withFolder = applyDispositionToProfile([], 'a@b.de', 'A', 'archive', 'archive');
    expect(withFolder[0].folderOverride).toBe('archive');
    const reset = applyDispositionToProfile(withFolder, 'a@b.de', 'A', 'relevant');
    expect(reset[0].folderOverride).toBeUndefined();
  });
});

describe('generateLearningSuggestions', () => {
  it('schlägt nichts vor, wenn nichts auffällt', () => {
    expect(generateLearningSuggestions([profile()], [], [])).toEqual([]);
  });

  it.each([
    [{deletedUnreadCount: 2}, 'always_newsletter', 'sug-news-'],
    [{archivedCount: 2}, 'always_archive', 'sug-arch-'],
    [{repliedCount: 2}, 'mark_vip', 'sug-vip-'],
    [{spamCount: 2}, 'block_spam', 'sug-spam-'],
  ] as const)('%j -> %s', (counts, action, idPrefix) => {
    const out = generateLearningSuggestions([profile(counts)], [], []);
    expect(out).toHaveLength(1);
    expect(out[0].suggestedAction).toBe(action);
    expect(out[0].id).toBe(`${idPrefix}a@example.com`);
    expect(out[0].reason).toContain('2×');
    expect(out[0].createdAt).toBe(NOW.toISOString());
  });

  it('braucht mindestens 2 Aktionen', () => {
    const p = profile({deletedUnreadCount: 1, archivedCount: 1, repliedCount: 1, spamCount: 1});
    expect(generateLearningSuggestions([p], [], [])).toEqual([]);
  });

  it('macht pro Absender nur einen Vorschlag (Priorität: Newsletter vor Archiv)', () => {
    const out = generateLearningSuggestions([profile({deletedUnreadCount: 3, archivedCount: 3, spamCount: 3})], [], []);
    expect(out.map((s) => s.suggestedAction)).toEqual(['always_newsletter']);
  });

  it('bietet VIP nicht an, wenn der Kontakt schon VIP ist', () => {
    expect(generateLearningSuggestions([profile({repliedCount: 5, isVip: true})], [], [])).toEqual([]);
  });

  it('überspringt Absender mit fester Disposition', () => {
    expect(generateLearningSuggestions([profile({spamCount: 5, disposition: 'blocked'})], [], [])).toEqual([]);
  });

  it('überspringt Absender mit aktiver Regel (Legacy und Bedingung)', () => {
    const p = profile({spamCount: 5});
    expect(generateLearningSuggestions([p], [rule({pattern: 'A@Example.com'})], [])).toEqual([]);
    const withCond = rule({
      matchType: 'keyword',
      pattern: 'x',
      conditions: [{id: 'c', field: 'sender', operator: 'equals', value: 'a@example.com'}],
    });
    expect(generateLearningSuggestions([p], [withCond], [])).toEqual([]);
  });

  it('deaktivierte Regeln verhindern Vorschläge nicht', () => {
    expect(generateLearningSuggestions([profile({spamCount: 5})], [rule({enabled: false})], [])).toHaveLength(1);
  });

  it('erzeugt keine Dubletten und ändert die Eingabe nicht', () => {
    const existing: LearningSuggestion[] = [
      {
        id: 'old',
        senderEmail: 'A@Example.com',
        senderName: 'A',
        suggestedAction: 'block_spam',
        reason: '',
        createdAt: '',
      },
    ];
    const out = generateLearningSuggestions([profile({spamCount: 5})], [], existing);
    expect(out).toHaveLength(1);
    expect(existing).toHaveLength(1);
  });

  it('begrenzt die Liste auf 12 Einträge', () => {
    const many = Array.from({length: 20}, (_, i) => profile({email: `u${i}@example.com`, spamCount: 3}));
    expect(generateLearningSuggestions(many, [], [])).toHaveLength(12);
  });
});

describe('detectRuleConflicts', () => {
  it('findet zwei Regeln mit gleichem Absender und verschiedenem Ziel', () => {
    const out = detectRuleConflicts([
      rule({id: '1', targetCategory: 'relevant'}),
      rule({id: '2', targetCategory: 'other'}),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ruleAId: '1', ruleBId: '2'});
    expect(out[0].message).toContain('a@example.com');
  });

  it('gleiche Ziele sind kein Konflikt', () => {
    expect(detectRuleConflicts([rule({id: '1'}), rule({id: '2'})])).toEqual([]);
  });

  it('unterschiedliche Absender sind kein Konflikt', () => {
    expect(
      detectRuleConflicts([rule({id: '1'}), rule({id: '2', pattern: 'b@example.com', targetCategory: 'other'})])
    ).toEqual([]);
  });

  it('ignoriert deaktivierte Regeln und Keyword-Regeln', () => {
    expect(
      detectRuleConflicts([rule({id: '1'}), rule({id: '2', targetCategory: 'other', enabled: false})])
    ).toEqual([]);
    expect(
      detectRuleConflicts([
        rule({id: '1', matchType: 'keyword', pattern: 'x'}),
        rule({id: '2', matchType: 'keyword', pattern: 'x', targetCategory: 'other'}),
      ])
    ).toEqual([]);
  });

  it('normalisiert führendes @ bei Domains und erkennt Bedingungs-Regeln', () => {
    const d1 = rule({id: '1', matchType: 'domain', pattern: '@Example.com'});
    const d2 = rule({
      id: '2',
      matchType: 'keyword',
      pattern: '',
      targetCategory: 'other',
      conditions: [{id: 'c', field: 'domain', operator: 'equals', value: 'example.com'}],
    });
    expect(detectRuleConflicts([d1, d2])).toHaveLength(1);
  });

  it('Regeln mit mehreren Bedingungen werden nicht verglichen', () => {
    const multi = (id: string, cat: 'relevant' | 'other') =>
      rule({
        id,
        matchType: 'keyword',
        pattern: '',
        targetCategory: cat,
        conditions: [
          {id: 'a', field: 'sender', operator: 'equals', value: 'a@example.com'},
          {id: 'b', field: 'subject', operator: 'contains', value: 'x'},
        ],
      });
    expect(detectRuleConflicts([multi('1', 'relevant'), multi('2', 'other')])).toEqual([]);
  });

  it('Aktionen (Ordner/Archiv/smartCategory) zählen als unterschiedliches Ziel', () => {
    expect(
      detectRuleConflicts([rule({id: '1'}), rule({id: '2', actions: {archive: true}})])
    ).toHaveLength(1);
    expect(
      detectRuleConflicts([rule({id: '1'}), rule({id: '2', actions: {smartCategory: 'newsletter'}})])
    ).toHaveLength(1);
    expect(
      detectRuleConflicts([rule({id: '1', actions: {archive: true}}), rule({id: '2', actions: {targetFolder: 'archive'}})])
    ).toEqual([]);
  });

  it('leere Liste ergibt keine Konflikte', () => {
    expect(detectRuleConflicts([])).toEqual([]);
  });
});

describe('detectPendingFollowUps', () => {
  const sent = (over: Partial<MailMessage> = {}) =>
    ({
      id: 's1',
      folder: 'sent',
      toEmail: 'Kunde@Example.com',
      fromEmail: 'ich@example.com',
      subject: 'Angebot',
      body: 'Können Sie das prüfen?',
      receivedAt: new Date(NOW.getTime() - 5 * DAY).toISOString(),
      ...over,
    }) as MailMessage;
  const inbox = (over: Partial<MailMessage> = {}) =>
    ({
      id: 'i1',
      folder: 'inbox',
      fromEmail: 'kunde@example.com',
      toEmail: 'ich@example.com',
      subject: 'Re',
      body: '',
      receivedAt: new Date(NOW.getTime() - 1 * DAY).toISOString(),
      ...over,
    }) as MailMessage;

  it('meldet alte gesendete Mails mit Frage ohne Antwort', () => {
    expect(detectPendingFollowUps([sent()])).toHaveLength(1);
  });

  it('erkennt Schlüsselwörter ohne Fragezeichen', () => {
    expect(detectPendingFollowUps([sent({body: 'Bitte um Rückmeldung.', subject: 'x'})])).toHaveLength(1);
  });

  it('meldet nichts, wenn die Mail nicht nach Warten aussieht', () => {
    expect(detectPendingFollowUps([sent({body: 'Danke.', subject: 'Gruß'})])).toEqual([]);
  });

  it('meldet nichts, wenn die Mail noch zu frisch ist', () => {
    const fresh = sent({receivedAt: new Date(NOW.getTime() - 1 * DAY).toISOString()});
    expect(detectPendingFollowUps([fresh])).toEqual([]);
    expect(detectPendingFollowUps([fresh], 1)).toHaveLength(1);
  });

  it('mindestens 1 Tag Schwelle, auch bei 0 oder negativen Werten', () => {
    const fresh = sent({receivedAt: new Date(NOW.getTime() - 0.5 * DAY).toISOString()});
    expect(detectPendingFollowUps([fresh], 0)).toEqual([]);
    expect(detectPendingFollowUps([fresh], -5)).toEqual([]);
  });

  it('ignoriert Mails, die nicht gesendet sind', () => {
    expect(detectPendingFollowUps([sent({folder: 'inbox'})])).toEqual([]);
  });

  it('meldet nichts, wenn der Empfänger später geantwortet hat', () => {
    expect(detectPendingFollowUps([sent(), inbox()])).toEqual([]);
  });

  it('eine ältere Antwort zählt nicht', () => {
    const older = inbox({receivedAt: new Date(NOW.getTime() - 10 * DAY).toISOString()});
    expect(detectPendingFollowUps([sent(), older])).toHaveLength(1);
  });

  it('followUpAt in der Vergangenheit meldet, in der Zukunft nicht', () => {
    const past = sent({followUpAt: new Date(NOW.getTime() - DAY).toISOString(), body: 'ok', subject: 'x'});
    const future = sent({followUpAt: new Date(NOW.getTime() + DAY).toISOString()});
    expect(detectPendingFollowUps([past])).toHaveLength(1);
    expect(detectPendingFollowUps([future])).toEqual([]);
  });
});

describe('formatDomainHint', () => {
  it.each([
    ['max@Example.com', 'example.com'],
    ['ohne-at', ''],
  ])('%s -> %j', (mail, expected) => {
    expect(formatDomainHint(mail)).toBe(expected);
  });
});
