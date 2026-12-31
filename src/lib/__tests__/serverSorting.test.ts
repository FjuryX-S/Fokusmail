import {describe, expect, it} from 'vitest';
import type {MailAccount, ServerSortingSettings} from '../../types/mail';
import {
  DEFAULT_OTHER_FOLDER_PATH,
  DEFAULT_SERVER_SORTING,
  FOKUSMAIL_OTHER_KEYWORD,
  FOKUSMAIL_RELEVANT_KEYWORD,
  THUNDERBIRD_OTHER_KEYWORD,
  THUNDERBIRD_RELEVANT_KEYWORD,
  buildCategoryKeywordPatch,
  detectCategoryFromKeywords,
  getEffectiveServerSorting,
  matchesOtherFolder,
  needsServerSortingPrompt,
  normalizeOtherFolderPath,
  parseImapFlags,
  resolveCategoryServerDestination,
  sanitizeKeywordList,
} from '../serverSorting';

describe('server sorting onboarding', () => {
  const account = {enabled: true, hasStoredCredentials: true, authStatus: 'verified' as const};
  it('asks new and existing connected accounts before changing the server', () => {
    expect(needsServerSortingPrompt(account)).toBe(true);
    expect(needsServerSortingPrompt({...account, serverSorting: DEFAULT_SERVER_SORTING})).toBe(true);
    expect(DEFAULT_SERVER_SORTING.moveOtherToFolder).toBe(false);
  });
  it('does not ask again after either answer or for already enabled accounts', () => {
    expect(needsServerSortingPrompt({...account, serverSortingPromptAnswered: true})).toBe(false);
    expect(needsServerSortingPrompt({...account, serverSorting: {...DEFAULT_SERVER_SORTING, moveOtherToFolder: true}})).toBe(false);
    expect(needsServerSortingPrompt({...account, enabled: false})).toBe(false);
    expect(needsServerSortingPrompt({...account, hasStoredCredentials: false})).toBe(false);
  });
});

describe('sanitizeKeywordList', () => {
  it('keeps safe RFC 3501 atom keywords and deduplicates case-insensitively', () => {
    expect(
      sanitizeKeywordList([
        ' $fokusmail_other ',
        '$FOKUSMAIL_OTHER',
        '$label1',
        'custom_tag.2-a',
      ])
    ).toEqual(['$fokusmail_other', '$label1', 'custom_tag.2-a']);
  });

  it('drops non-arrays, non-strings, CRLF, spaces, quotes and backslash flags', () => {
    expect(sanitizeKeywordList('not-an-array')).toEqual([]);
    expect(
      sanitizeKeywordList([
        42,
        null,
        '',
        'has space',
        'bad\r\nflag',
        'bad"quote',
        '\\Seen',
        'x'.repeat(70),
        '$ok',
      ])
    ).toEqual(['$ok']);
  });

  it('respects maxCount cap', () => {
    const many = Array.from({length: 20}, (_, i) => `kw${i}`);
    expect(sanitizeKeywordList(many)).toHaveLength(12);
    expect(sanitizeKeywordList(many, 3)).toEqual(['kw0', 'kw1', 'kw2']);
  });
});

describe('parseImapFlags', () => {
  it('parses \\Seen, \\Flagged and custom keywords while ignoring system flags', () => {
    expect(
      parseImapFlags(
        '* 1 FETCH (UID 42 FLAGS (\\Seen \\Flagged \\Answered \\Recent $fokusmail_other $label2 $LABEL2 bad"flag \\Custom))'
      )
    ).toEqual({
      isRead: true,
      isStarred: true,
      keywords: ['$fokusmail_other', '$label2'],
    });
  });

  it('returns empty defaults when FLAGS attribute is missing or empty', () => {
    expect(parseImapFlags('* 1 FETCH (UID 42)')).toEqual({
      isRead: false,
      isStarred: false,
      keywords: [],
    });
    expect(parseImapFlags('* 1 FETCH (FLAGS ())')).toEqual({
      isRead: false,
      isStarred: false,
      keywords: [],
    });
  });
});

describe('getEffectiveServerSorting / normalizeOtherFolderPath', () => {
  it('falls back to defaults when undefined', () => {
    expect(getEffectiveServerSorting(undefined)).toEqual(DEFAULT_SERVER_SORTING);
  });

  it('normalizes user folder paths and strips control characters and outer slashes', () => {
    expect(normalizeOtherFolderPath('  /INBOX/Sonstiges\\  ')).toBe('INBOX/Sonstiges');
    expect(normalizeOtherFolderPath('Sonstiges\r\n')).toBe('Sonstiges');
    expect(normalizeOtherFolderPath('   ')).toBe(DEFAULT_OTHER_FOLDER_PATH);
    expect(normalizeOtherFolderPath('x'.repeat(121))).toBe(DEFAULT_OTHER_FOLDER_PATH);
  });

  it('normalizes custom settings', () => {
    expect(
      getEffectiveServerSorting({
        keywordMode: 'thunderbird',
        moveOtherToFolder: true,
        otherFolderPath: ' /Archiv/Spaeter/ ',
      })
    ).toEqual({
      keywordMode: 'thunderbird',
      moveOtherToFolder: true,
      otherFolderPath: 'Archiv/Spaeter',
    });
  });
});

describe('detectCategoryFromKeywords', () => {
  it('detects FokusMail keywords case-insensitively', () => {
    expect(detectCategoryFromKeywords([FOKUSMAIL_RELEVANT_KEYWORD.toUpperCase()], 'fokusmail')).toBe('relevant');
    expect(detectCategoryFromKeywords([FOKUSMAIL_OTHER_KEYWORD], 'fokusmail')).toBe('other');
  });

  it('ignores Thunderbird tags in fokusmail mode but reads them in thunderbird mode', () => {
    expect(detectCategoryFromKeywords([THUNDERBIRD_RELEVANT_KEYWORD], 'fokusmail')).toBeNull();
    expect(detectCategoryFromKeywords([THUNDERBIRD_OTHER_KEYWORD], 'fokusmail')).toBeNull();
    expect(detectCategoryFromKeywords([THUNDERBIRD_RELEVANT_KEYWORD], 'thunderbird')).toBe('relevant');
    expect(detectCategoryFromKeywords([THUNDERBIRD_OTHER_KEYWORD], 'thunderbird')).toBe('other');
  });

  it('still recognizes FokusMail keywords in thunderbird mode and prioritizes them', () => {
    expect(detectCategoryFromKeywords([FOKUSMAIL_OTHER_KEYWORD, THUNDERBIRD_RELEVANT_KEYWORD], 'thunderbird')).toBe('other');
    expect(detectCategoryFromKeywords([FOKUSMAIL_RELEVANT_KEYWORD], 'thunderbird')).toBe('relevant');
  });

  it('returns null when mode is off or no relevant keywords exist', () => {
    expect(detectCategoryFromKeywords([FOKUSMAIL_OTHER_KEYWORD], 'off')).toBeNull();
    expect(detectCategoryFromKeywords([], 'fokusmail')).toBeNull();
    expect(detectCategoryFromKeywords(undefined, 'fokusmail')).toBeNull();
    expect(detectCategoryFromKeywords(['$label2', '$Forwarded'], 'thunderbird')).toBeNull();
  });
});

describe('buildCategoryKeywordPatch', () => {
  it('returns null when mode is off or settings undefined', () => {
    expect(buildCategoryKeywordPatch('other', undefined)).toBeNull();
    expect(
      buildCategoryKeywordPatch('relevant', {
        keywordMode: 'off',
        moveOtherToFolder: false,
        otherFolderPath: 'Sonstiges',
      })
    ).toBeNull();
  });

  it('builds minimal FokusMail keyword patches', () => {
    const settings: ServerSortingSettings = {
      keywordMode: 'fokusmail',
      moveOtherToFolder: false,
      otherFolderPath: 'Sonstiges',
    };
    expect(buildCategoryKeywordPatch('relevant', settings)).toEqual({
      addKeywords: [FOKUSMAIL_RELEVANT_KEYWORD],
      removeKeywords: [FOKUSMAIL_OTHER_KEYWORD],
    });
    expect(buildCategoryKeywordPatch('other', settings)).toEqual({
      addKeywords: [FOKUSMAIL_OTHER_KEYWORD],
      removeKeywords: [FOKUSMAIL_RELEVANT_KEYWORD],
    });
  });

  it('builds Thunderbird label patches without touching unrelated tags', () => {
    const settings: ServerSortingSettings = {
      keywordMode: 'thunderbird',
      moveOtherToFolder: false,
      otherFolderPath: 'Sonstiges',
    };
    expect(buildCategoryKeywordPatch('relevant', settings)).toEqual({
      addKeywords: [THUNDERBIRD_RELEVANT_KEYWORD],
      removeKeywords: [THUNDERBIRD_OTHER_KEYWORD],
    });
    expect(buildCategoryKeywordPatch('other', settings)).toEqual({
      addKeywords: [THUNDERBIRD_OTHER_KEYWORD],
      removeKeywords: [THUNDERBIRD_RELEVANT_KEYWORD],
    });
  });
});

describe('matchesOtherFolder / resolveCategoryServerDestination', () => {
  const enabled: ServerSortingSettings = {
    keywordMode: 'fokusmail',
    moveOtherToFolder: true,
    otherFolderPath: 'INBOX/Sonstiges',
  };

  it('matches only when enabled and never matches INBOX', () => {
    expect(matchesOtherFolder('INBOX/Sonstiges', undefined)).toBe(false);
    expect(
      matchesOtherFolder('INBOX/Sonstiges', {...enabled, moveOtherToFolder: false})
    ).toBe(false);
    expect(matchesOtherFolder('INBOX', enabled)).toBe(false);
    expect(matchesOtherFolder('', enabled)).toBe(false);
    expect(matchesOtherFolder('inbox/sonstiges', enabled)).toBe(true);
    expect(matchesOtherFolder('Archive', enabled)).toBe(false);
  });

  it('resolves destination mailbox path for inbox messages only', () => {
    const acc: Pick<MailAccount, 'serverSorting' | 'mailboxes'> = {
      serverSorting: enabled,
      mailboxes: [
        {path: 'INBOX', name: 'Posteingang', role: 'inbox', target: 'inbox', enabled: true},
        {path: 'Inbox/Sonstiges', name: 'Sonstiges', role: 'other', target: 'inbox', enabled: true},
      ],
    };
    expect(resolveCategoryServerDestination('other', 'trash', acc)).toBeNull();
    expect(resolveCategoryServerDestination('other', 'inbox', {mailboxes: acc.mailboxes})).toBeNull();
    expect(resolveCategoryServerDestination('relevant', 'inbox', acc)).toBe('INBOX');
    expect(resolveCategoryServerDestination('other', 'inbox', acc)).toBe('Inbox/Sonstiges');
    expect(
      resolveCategoryServerDestination('other', 'inbox', {serverSorting: enabled, mailboxes: undefined})
    ).toBe('INBOX/Sonstiges');
  });
});
