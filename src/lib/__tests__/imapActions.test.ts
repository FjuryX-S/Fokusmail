import {describe, expect, it} from 'vitest';
import {
  MAX_ACTIONS_PER_REQUEST,
  buildActionCommands,
  isValidMailboxPath,
  looksLikeNotFound,
  parseCapabilities,
  parseCopyUid,
  quoteImap,
  sanitizeActions,
  sanitizeKeywordList,
  sanitizeOutgoingAttachments,
  sanitizeSearchQuery,
  sanitizeUidList,
} from '../imapActions';

describe('sanitizeActions', () => {
  it('accepts valid actions', () => {
    const out = sanitizeActions([
      {op: 'flags', uid: '12', seen: true},
      {op: 'flags', uid: '13', flagged: false},
      {op: 'move', uid: '14', dest: 'Archive'},
      {op: 'delete', uid: '15'},
    ]);
    expect(out).toHaveLength(4);
    expect(out?.[0]).toMatchObject({op: 'flags', seen: true});
  });

  it.each([
    ['not an array', 'x'],
    ['empty', []],
    ['null item', [null]],
    ['bad uid', [{op: 'delete', uid: '1; DELETE'}]],
    ['numeric uid', [{op: 'delete', uid: 5}]],
    ['flags without change', [{op: 'flags', uid: '1'}]],
    ['move without dest', [{op: 'move', uid: '1'}]],
    ['move dest with CRLF', [{op: 'move', uid: '1', dest: 'A\r\nB'}]],
    ['unknown op', [{op: 'wipe', uid: '1'}]],
  ])('rejects %s', (_n, raw) => expect(sanitizeActions(raw)).toBeNull());

  it('rejects too many actions', () => {
    const many = Array.from({length: MAX_ACTIONS_PER_REQUEST + 1}, (_, i) => ({op: 'delete', uid: String(i + 1)}));
    expect(sanitizeActions(many)).toBeNull();
  });
});

describe('isValidMailboxPath', () => {
  it.each([
    ['INBOX', true],
    ['[Gmail]/Alle Nachrichten', true],
    ['', false],
    ['a\nb', false],
    ['x'.repeat(256), false],
  ])('%j -> %s', (v, expected) => expect(isValidMailboxPath(v)).toBe(expected));
  it('rejects non strings', () => expect(isValidMailboxPath(5)).toBe(false));
});

describe('quoteImap', () => {
  it('escapes quotes and backslashes', () => expect(quoteImap('a"b\\c')).toBe('"a\\"b\\\\c"'));
});

describe('parseCapabilities', () => {
  it('detects MOVE and UIDPLUS', () => {
    expect(parseCapabilities('* CAPABILITY IMAP4rev1 MOVE UIDPLUS')).toEqual({move: true, uidplus: true});
  });
  it('is false when missing', () => {
    expect(parseCapabilities('* CAPABILITY IMAP4rev1 IDLE')).toEqual({move: false, uidplus: false});
  });
});

describe('buildActionCommands', () => {
  const full = {move: true, uidplus: true};
  const none = {move: false, uidplus: false};

  it('builds flag commands', () => {
    expect(buildActionCommands({op: 'flags', uid: '5', seen: true, flagged: false}, full)).toEqual([
      'UID STORE 5 +FLAGS.SILENT (\\Seen)',
      'UID STORE 5 -FLAGS.SILENT (\\Flagged)',
    ]);
    expect(buildActionCommands({op: 'flags', uid: '5', seen: false}, full)).toEqual([
      'UID STORE 5 -FLAGS.SILENT (\\Seen)',
    ]);
  });

  it('uses UID MOVE when available', () => {
    expect(buildActionCommands({op: 'move', uid: '7', dest: 'Trash'}, full)).toEqual(['UID MOVE 7 "Trash"']);
  });

  it('falls back to copy + delete flag (+ expunge with UIDPLUS)', () => {
    expect(buildActionCommands({op: 'move', uid: '7', dest: 'Trash'}, {move: false, uidplus: true})).toEqual([
      'UID COPY 7 "Trash"',
      'UID STORE 7 +FLAGS.SILENT (\\Deleted)',
      'UID EXPUNGE 7',
    ]);
  });

  it('falls back to COPY and marks the source deleted without UIDPLUS, but never expunges', () => {
    expect(buildActionCommands({op: 'move', uid: '17', dest: 'Archive'}, {move: false, uidplus: false})).toEqual([
      'UID COPY 17 "Archive"',
      'UID STORE 17 +FLAGS.SILENT (\\Deleted)',
    ]);
  });

  it('prefers MOVE even when UIDPLUS is absent', () => {
    expect(buildActionCommands({op: 'move', uid: '18', dest: 'Archive'}, {move: true, uidplus: false})).toEqual([
      'UID MOVE 18 "Archive"',
    ]);
  });

  it('never sends a global EXPUNGE without UIDPLUS', () => {
    const cmds = [
      ...buildActionCommands({op: 'move', uid: '7', dest: 'T'}, none),
      ...buildActionCommands({op: 'delete', uid: '8'}, none),
    ];
    expect(cmds.some((c) => c === 'EXPUNGE')).toBe(false);
    expect(cmds).toContain('UID STORE 8 +FLAGS.SILENT (\\Deleted)');
  });

  it('delete with UIDPLUS expunges only that uid', () => {
    expect(buildActionCommands({op: 'delete', uid: '9'}, full)).toEqual([
      'UID STORE 9 +FLAGS.SILENT (\\Deleted)',
      'UID EXPUNGE 9',
    ]);
  });
});

describe('parseCopyUid / looksLikeNotFound', () => {
  it('reads the new uid', () => {
    expect(parseCopyUid('* OK [COPYUID 38505 304 3956] Done')).toBe('3956');
    expect(parseCopyUid('B5 OK [COPYUID 1 2 33] ok')).toBe('33');
  });
  it('returns undefined otherwise', () => {
    expect(parseCopyUid('* OK nothing')).toBeUndefined();
  });
  it('recognises missing messages', () => {
    expect(looksLikeNotFound('B3 NO [NONEXISTENT] Unknown Mailbox')).toBe(true);
    expect(looksLikeNotFound('B3 NO No such message')).toBe(true);
    expect(looksLikeNotFound('B3 NO Server busy')).toBe(false);
  });
});

describe('IMAP keyword actions', () => {
  const full = {move: true, uidplus: true};

  it('sanitizes keyword arrays strictly', () => {
    expect(
      sanitizeKeywordList(['$fokusmail_other', '$FOKUSMAIL_OTHER', '$label1', 'bad kw', 'a\r\nb', 'a"b', '\\Seen'])
    ).toEqual(['$fokusmail_other', '$label1']);
    expect(sanitizeKeywordList(null)).toEqual([]);
  });

  it('accepts flags actions that only update keywords and drops unsafe tokens', () => {
    const out = sanitizeActions([
      {
        op: 'flags',
        uid: '21',
        addKeywords: ['$fokusmail_other', 'bad kw', 'a\r\nb'],
        removeKeywords: ['$fokusmail_relevant', '"quoted"'],
      },
    ]);
    expect(out).toEqual([
      {
        op: 'flags',
        uid: '21',
        addKeywords: ['$fokusmail_other'],
        removeKeywords: ['$fokusmail_relevant'],
      },
    ]);
  });

  it('rejects flags actions whose keywords are all unsafe', () => {
    expect(
      sanitizeActions([{op: 'flags', uid: '22', addKeywords: ['bad kw', '\\Seen', 'x\r\ny']}])
    ).toBeNull();
  });

  it('builds UID STORE keyword commands safely', () => {
    expect(
      buildActionCommands(
        {
          op: 'flags',
          uid: '23',
          addKeywords: ['$label1', 'bad kw'],
          removeKeywords: ['$label5'],
        },
        full
      )
    ).toEqual([
      'UID STORE 23 +FLAGS.SILENT ($label1)',
      'UID STORE 23 -FLAGS.SILENT ($label5)',
    ]);
  });
});

describe('sanitizeUidList', () => {
  it('accepts numeric UIDs and deduplicates them', () => {
    expect(sanitizeUidList(['12', ' 42 ', '12', '7'])).toEqual(['12', '42', '7']);
  });

  it('drops non-strings, CRLF, non-digits and overly long values', () => {
    expect(sanitizeUidList(['1', 2, null, '3\r\n4', '1:5', 'abc', '12345678901', '99'])).toEqual([
      '1',
      '99',
    ]);
    expect(sanitizeUidList('12')).toEqual([]);
  });

  it('respects maxCount cap', () => {
    expect(sanitizeUidList(['1', '2', '3', '4', '5'], 3)).toEqual(['1', '2', '3']);
  });
});

describe('sanitizeSearchQuery', () => {
  it('cleans control characters and trims valid queries', () => {
    expect(sanitizeSearchQuery('  Rechnung\r\n"2026"  ')).toBe('Rechnung 2026');
    expect(sanitizeSearchQuery('a')).toBeNull();
    expect(sanitizeSearchQuery(null)).toBeNull();
    expect(sanitizeSearchQuery('x'.repeat(120))).toHaveLength(120);
    expect(sanitizeSearchQuery('x'.repeat(121))).toBeNull();
  });
});

describe('sanitizeOutgoingAttachments', () => {
  it('accepts valid base64 attachments and rejects malformed/oversized input', () => {
    const valid = sanitizeOutgoingAttachments([
      {name: 'dir/test.pdf', mimeType: 'application/pdf', contentBase64: 'SGVsbG8='},
    ]);
    expect(valid).toEqual([
      {name: 'test.pdf', mimeType: 'application/pdf', contentBase64: 'SGVsbG8='},
    ]);
    expect(sanitizeOutgoingAttachments(undefined)).toEqual([]);
    expect(sanitizeOutgoingAttachments('invalid')).toBeNull();
    expect(sanitizeOutgoingAttachments([{name: 'x', contentBase64: '***bad***'}])).toBeNull();
    expect(
      sanitizeOutgoingAttachments(
        Array.from({length: 11}, () => ({name: 'a.txt', contentBase64: 'QQ=='}))
      )
    ).toBeNull();
  });
});
