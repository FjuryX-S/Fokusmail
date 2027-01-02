import {describe, expect, it} from 'vitest';
import {
  buildMailboxSettings,
  decodeImapUtf7,
  defaultInboxMailbox,
  defaultTargetForRole,
  detectMailboxRole,
  detectMobileDataSaver,
  extractMailboxUids,
  findLocalSentDuplicate,
  getMailboxHierarchy,
  getMailboxSyncBudget,
  getNavCustomMailboxes,
  getSyncMailboxes,
  isInboxPath,
  lastPathSegment,
  mailboxKey,
  messageBelongsToMailbox,
  messageIdFor,
  messageIdPrefix,
  orderMailboxesForSync,
  resolvePullRefreshTarget,
  selectRefreshMailboxes,
  shouldStopMailboxSync,
  sortMailboxesHierarchically,
  type ListedMailbox,
} from '../mailboxes';
import type {SyncMailbox} from '../../types/mail';

const box = (path: string, attributes: string[] = [], delimiter: string | null = '/'): ListedMailbox => ({
  path,
  delimiter,
  attributes,
});

describe('isInboxPath', () => {
  it.each([
    ['INBOX', true],
    ['inbox', true],
    [' Inbox ', true],
    ['INBOX/Sub', false],
    ['Sent', false],
    ['', false],
  ])('%j -> %s', (p, expected) => expect(isInboxPath(p)).toBe(expected));
});

describe('decodeImapUtf7', () => {
  it.each([
    ['INBOX', 'INBOX'],
    ['Entw&APw-rfe', 'Entwürfe'],
    ['Gel&APY-scht', 'Gelöscht'],
    ['Gesendete Objekte', 'Gesendete Objekte'],
    ['Tom &- Jerry', 'Tom & Jerry'],
    ['&AOQ-&APY-&APw-', 'äöü'],
    ['&2D3eAA-', String.fromCharCode(0xd83d, 0xde00)],
    ['Kaputt &!!-', 'Kaputt &!!-'],
    ['', ''],
  ])('%j -> %j', (input, expected) => expect(decodeImapUtf7(input)).toBe(expected));
});

describe('lastPathSegment', () => {
  it('nimmt das letzte Segment', () => {
    expect(lastPathSegment('INBOX.Sent', '.')).toBe('Sent');
    expect(lastPathSegment('[Gmail]/Sent Mail', '/')).toBe('Sent Mail');
  });
  it('ohne Trennzeichen oder bei leerem Segment', () => {
    expect(lastPathSegment('Sent', null)).toBe('Sent');
    expect(lastPathSegment('Ordner/', '/')).toBe('Ordner/');
  });
});

describe('detectMailboxRole', () => {
  it.each([
    [box('INBOX'), 'inbox'],
    [box('Foo', ['\\Sent']), 'sent'],
    [box('Foo', ['\\Drafts']), 'drafts'],
    [box('Foo', ['\\Trash']), 'trash'],
    [box('Foo', ['\\Junk']), 'junk'],
    [box('Foo', ['\\Archive']), 'archive'],
    [box('Foo', ['\\All']), 'archive'],
    [box('Foo', ['\\SENT']), 'sent'],
    [box('Foo', ['\\HasNoChildren', '\\Drafts']), 'drafts'],
    [box('Sent'), 'sent'],
    [box('Sent Items'), 'sent'],
    [box('Gesendete Objekte'), 'sent'],
    [box('INBOX.Gesendet', [], '.'), 'sent'],
    [box('Entw&APw-rfe'), 'drafts'],
    [box('Drafts'), 'drafts'],
    [box('Papierkorb'), 'trash'],
    [box('Deleted Items'), 'trash'],
    [box('Gel&APY-scht'), 'trash'],
    [box('Spam'), 'junk'],
    [box('Junk E-mail'), 'junk'],
    [box('Archiv'), 'archive'],
    [box('Projekte'), 'other'],
    [box('[Gmail]/Wichtig'), 'other'],
  ])('%j -> %s', (b, role) => expect(detectMailboxRole(b)).toBe(role));

  it('Attribute haben Vorrang vor dem Namen', () => {
    expect(detectMailboxRole(box('Sent', ['\\Trash']))).toBe('trash');
  });
});

describe('defaultTargetForRole', () => {
  it.each([
    ['inbox', 'inbox'],
    ['sent', 'sent'],
    ['drafts', 'drafts'],
    ['trash', 'trash'],
    ['junk', 'spam'],
    ['archive', 'archive'],
    ['other', 'archive'],
  ] as const)('%s -> %s', (role, folder) => expect(defaultTargetForRole(role)).toBe(folder));
});

describe('buildMailboxSettings', () => {
  const listing = [
    box('Zeta'),
    box('Trash', ['\\Trash']),
    box('Sent', ['\\Sent']),
    box('INBOX'),
    box('Drafts', ['\\Drafts']),
    box('Junk', ['\\Junk']),
    box('Archive', ['\\Archive']),
    box('Alpha'),
  ];

  it('sortiert: Posteingang, Gesendet, Entwürfe, Archiv, Spam, Papierkorb, Rest alphabetisch', () => {
    const names = buildMailboxSettings(listing).map((m) => m.name);
    expect(names).toEqual(['Posteingang', 'Sent', 'Drafts', 'Archive', 'Junk', 'Trash', 'Alpha', 'Zeta']);
  });

  it('aktiviert standardmäßig nur Posteingang, Gesendet und Entwürfe', () => {
    const enabled = buildMailboxSettings(listing)
      .filter((m) => m.enabled)
      .map((m) => m.role);
    expect(enabled).toEqual(['inbox', 'sent', 'drafts']);
  });

  it('weist Ziel-Ordner zu', () => {
    const targets = Object.fromEntries(buildMailboxSettings(listing).map((m) => [m.name, m.target]));
    expect(targets).toMatchObject({Posteingang: 'inbox', Sent: 'sent', Junk: 'spam', Trash: 'trash', Alpha: 'archive'});
  });

  it('behält frühere Entscheidungen des Nutzers', () => {
    const existing: SyncMailbox[] = [
      {path: 'Trash', name: 'Trash', role: 'trash', target: 'archive', enabled: true},
      {path: 'Sent', name: 'Sent', role: 'sent', target: 'sent', enabled: false},
    ];
    const result = buildMailboxSettings(listing, existing);
    expect(result.find((m) => m.path === 'Trash')).toMatchObject({enabled: true, target: 'archive'});
    expect(result.find((m) => m.path === 'Sent')).toMatchObject({enabled: false});
  });

  it('überspringt nicht auswählbare Ordner und Dubletten', () => {
    const result = buildMailboxSettings([
      box('INBOX'),
      box('[Gmail]', ['\\Noselect']),
      box('Ghost', ['\\NonExistent']),
      box('Sent', ['\\Sent']),
      box('Sent', ['\\Sent']),
      box('', []),
    ]);
    expect(result.map((m) => m.path)).toEqual(['INBOX', 'Sent']);
  });

  it('ergänzt den Posteingang, wenn der Server ihn nicht listet', () => {
    const result = buildMailboxSettings([box('Sent', ['\\Sent'])]);
    expect(result[0]).toMatchObject({path: 'INBOX', enabled: true});
  });

  it('dekodiert Namen mit Umlauten', () => {
    const result = buildMailboxSettings([box('INBOX'), box('Entw&APw-rfe')]);
    expect(result.find((m) => m.role === 'drafts')?.name).toBe('Entwürfe');
    expect(result.find((m) => m.role === 'drafts')?.path).toBe('Entw&APw-rfe');
  });

  it('leere Liste ergibt nur den Posteingang', () => {
    expect(buildMailboxSettings([])).toEqual([defaultInboxMailbox()]);
  });
});

describe('getSyncMailboxes', () => {
  it('ohne Einstellungen nur der Posteingang', () => {
    expect(getSyncMailboxes(undefined)).toEqual([defaultInboxMailbox()]);
    expect(getSyncMailboxes([])).toEqual([defaultInboxMailbox()]);
  });

  it('liefert nur aktivierte Ordner', () => {
    const list: SyncMailbox[] = [
      {path: 'INBOX', name: 'Posteingang', role: 'inbox', target: 'inbox', enabled: true},
      {path: 'Sent', name: 'Sent', role: 'sent', target: 'sent', enabled: false},
      {path: 'Drafts', name: 'Drafts', role: 'drafts', target: 'drafts', enabled: true},
    ];
    expect(getSyncMailboxes(list).map((m) => m.path)).toEqual(['INBOX', 'Drafts']);
  });

  it('fällt auf den Posteingang zurück, wenn alles abgeschaltet ist', () => {
    const list: SyncMailbox[] = [{path: 'Sent', name: 'Sent', role: 'sent', target: 'sent', enabled: false}];
    expect(getSyncMailboxes(list)).toEqual([defaultInboxMailbox()]);
  });
});

describe('Nachrichten-IDs', () => {
  it('Posteingang behält das bisherige Format', () => {
    expect(mailboxKey('INBOX')).toBe('');
    expect(messageIdFor('acc1', 'INBOX', '42')).toBe('imap-acc1-42');
    expect(messageIdPrefix('acc1', 'inbox')).toBe('imap-acc1-');
  });

  it('andere Ordner bekommen einen eigenen Schlüssel', () => {
    const a = messageIdFor('acc1', 'Sent', '42');
    const b = messageIdFor('acc1', 'Drafts', '42');
    expect(a).not.toBe(b);
    expect(a).toMatch(/^imap-acc1-m[0-9a-z]+~42$/);
    expect(messageIdFor('acc1', 'Sent', '42')).toBe(a);
  });

  it('Schlüssel unterscheidet Ordnernamen', () => {
    const keys = new Set(['Sent', 'Drafts', 'Trash', 'Archive', 'Spam', 'Projekte/A', 'Projekte/B'].map(mailboxKey));
    expect(keys.size).toBe(7);
  });

  it.each([
    ['imap-acc1-42', 'acc1', 'INBOX', true],
    ['imap-acc1-42', 'acc1', 'Sent', false],
    ['imap-acc2-42', 'acc1', 'INBOX', false],
    ['imap-acc1-abc', 'acc1', 'INBOX', false],
  ])('%s gehört zu %s/%s -> %s', (id, acc, path, expected) => {
    expect(messageBelongsToMailbox(id, acc, path)).toBe(expected);
  });

  it('Ordner-IDs gehören nicht zum Posteingang, aber zu ihrem Ordner', () => {
    const sentId = messageIdFor('acc1', 'Sent', '7');
    expect(messageBelongsToMailbox(sentId, 'acc1', 'Sent')).toBe(true);
    expect(messageBelongsToMailbox(sentId, 'acc1', 'INBOX')).toBe(false);
    expect(messageBelongsToMailbox(sentId, 'acc1', 'Drafts')).toBe(false);
  });
});

describe('findLocalSentDuplicate', () => {
  const T = Date.parse('2026-06-17T10:00:00.000Z');
  const local = (over: Partial<Parameters<typeof findLocalSentDuplicate>[0][number]> = {}) => ({
    id: 'sent-1',
    accountId: 'a1',
    folder: 'sent',
    subject: 'Angebot',
    toEmail: 'kunde@example.com',
    receivedAt: new Date(T).toISOString(),
    ...over,
  });
  const incoming = (over: Partial<Parameters<typeof findLocalSentDuplicate>[1]> = {}) => ({
    accountId: 'a1',
    subject: 'Angebot',
    toEmail: 'kunde@example.com',
    receivedAt: new Date(T + 60_000).toISOString(),
    ...over,
  });

  it('findet die lokale Kopie', () => {
    expect(findLocalSentDuplicate([local()], incoming())).toBe('sent-1');
  });

  it('ignoriert Groß-/Kleinschreibung, Leerzeichen und Empfängerlisten', () => {
    expect(findLocalSentDuplicate([local({subject: '  ANGEBOT  '})], incoming({subject: 'angebot'}))).toBe('sent-1');
    expect(findLocalSentDuplicate([local({toEmail: 'KUNDE@Example.com'})], incoming())).toBe('sent-1');
    expect(findLocalSentDuplicate([local({toEmail: 'kunde@example.com, x@y.de'})], incoming())).toBe('sent-1');
  });

  it.each([
    ['anderes Konto', {accountId: 'a2'}],
    ['anderer Betreff', {subject: 'Anderes'}],
    ['anderer Empfänger', {toEmail: 'x@y.de'}],
    ['zu großer Zeitabstand', {receivedAt: new Date(T + 31 * 60_000).toISOString()}],
    ['ungültige Zeit', {receivedAt: 'kaputt'}],
    ['leerer Empfänger', {toEmail: ''}],
  ])('kein Treffer bei %s', (_n, over) => {
    expect(findLocalSentDuplicate([local()], incoming(over))).toBeUndefined();
  });

  it('berücksichtigt nur lokale gesendete Kopien', () => {
    expect(findLocalSentDuplicate([local({id: 'imap-a1-m1~5'})], incoming())).toBeUndefined();
    expect(findLocalSentDuplicate([local({folder: 'inbox'})], incoming())).toBeUndefined();
  });

  it('ohne Kandidaten kein Treffer', () => {
    expect(findLocalSentDuplicate([], incoming())).toBeUndefined();
  });
});

describe('getMailboxSyncBudget', () => {
  it('nutzt abgestufte Grenzen je nach Ordnerrolle im Smart-Modus', () => {
    expect(getMailboxSyncBudget('inbox', 'smart').initialLimit).toBe(150);
    expect(getMailboxSyncBudget('sent', 'smart').initialLimit).toBe(100);
    expect(getMailboxSyncBudget('archive', 'smart').initialLimit).toBe(50);
    expect(getMailboxSyncBudget('trash', 'smart').initialLimit).toBe(30);
    expect(getMailboxSyncBudget('junk', 'smart').maxAgeDays).toBe(30);
  });

  it('ist im Sparsam-Modus deutlich kleiner als im Vollständig-Modus', () => {
    expect(getMailboxSyncBudget('inbox', 'compact').initialLimit).toBeLessThan(
      getMailboxSyncBudget('inbox', 'smart').initialLimit
    );
    expect(getMailboxSyncBudget('archive', 'smart').initialLimit).toBeLessThan(
      getMailboxSyncBudget('archive', 'full').initialLimit
    );
    expect(getMailboxSyncBudget('archive', 'full').maxAgeDays).toBeUndefined();
  });

  it('reduziert Bytes und Paketgröße automatisch im Datensparmodus (unterwegs)', () => {
    const wifiInbox = getMailboxSyncBudget('inbox', 'smart', {dataSaver: false});
    const mobileInbox = getMailboxSyncBudget('inbox', 'smart', {dataSaver: true});
    const wifiArchive = getMailboxSyncBudget('archive', 'smart', {dataSaver: false});
    const mobileArchive = getMailboxSyncBudget('archive', 'smart', {dataSaver: true});
    expect(mobileInbox.bodyBytes).toBeLessThan(wifiInbox.bodyBytes);
    expect(mobileInbox.batchSize).toBeLessThan(wifiInbox.batchSize);
    expect(mobileArchive.bodyBytes).toBe(32_768);
    expect(mobileArchive.bodyBytes).toBeLessThan(wifiArchive.bodyBytes);
  });
});

describe('extractMailboxUids', () => {
  it('extrahiert nur die numerischen UIDs des passenden Ordners', () => {
    const sentId = messageIdFor('acc1', 'Sent', '7');
    const msgs = [
      {id: 'imap-acc1-42'},
      {id: 'imap-acc1-41'},
      {id: 'imap-acc2-99'},
      {id: sentId},
      {id: 'sent-12345'},
    ];
    expect(extractMailboxUids(msgs, 'acc1', 'INBOX')).toEqual(['42', '41']);
    expect(extractMailboxUids(msgs, 'acc1', 'Sent')).toEqual(['7']);
    expect(extractMailboxUids(msgs, 'acc1', 'INBOX', 1)).toEqual(['42']);
  });
});

describe('orderMailboxesForSync', () => {
  const boxes: SyncMailbox[] = [
    {path: 'Trash', name: 'Papierkorb', role: 'trash', target: 'trash', enabled: true},
    {path: 'Archive', name: 'Archiv', role: 'archive', target: 'archive', enabled: true},
    {path: 'Sent', name: 'Gesendet', role: 'sent', target: 'sent', enabled: true},
    {path: 'INBOX', name: 'Posteingang', role: 'inbox', target: 'inbox', enabled: true},
  ];

  it('lädt immer Posteingang zuerst und priorisiert den aktuell geöffneten Ordner', () => {
    expect(orderMailboxesForSync(boxes, 'trash').map((b) => b.path)).toEqual([
      'INBOX',
      'Trash',
      'Sent',
      'Archive',
    ]);
  });
});

describe('shouldStopMailboxSync', () => {
  const now = Date.parse('2026-12-21T12:00:00.000Z');
  const day = 86_400_000;
  const archiveBudget = getMailboxSyncBudget('archive', 'smart');

  it('stoppt sofort bei leerem Batch oder ohne weitere Server-Seiten', () => {
    expect(
      shouldStopMailboxSync({
        forceFull: false,
        isInitialEmpty: true,
        batchNewCount: 0,
        batchSize: 0,
        fetchedUpTo: 0,
        hasMore: true,
        budget: archiveBudget,
      })
    ).toBe(true);
    expect(
      shouldStopMailboxSync({
        forceFull: false,
        isInitialEmpty: true,
        batchNewCount: 10,
        batchSize: 10,
        fetchedUpTo: 10,
        hasMore: false,
        budget: archiveBudget,
      })
    ).toBe(true);
  });

  it('stoppt beim Aktualisieren sofort, wenn keine neuen Nachrichten im ersten Batch sind', () => {
    expect(
      shouldStopMailboxSync({
        forceFull: false,
        isInitialEmpty: false,
        batchNewCount: 0,
        batchSize: 50,
        fetchedUpTo: 50,
        hasMore: true,
        budget: getMailboxSyncBudget('inbox', 'smart'),
      })
    ).toBe(true);
  });

  it('stoppt bei Erreichen des Ordner-Limits im Smart-Modus', () => {
    expect(
      shouldStopMailboxSync({
        forceFull: false,
        isInitialEmpty: true,
        batchNewCount: 50,
        batchSize: 50,
        fetchedUpTo: 50,
        hasMore: true,
        budget: archiveBudget,
      })
    ).toBe(true);
  });

  it('stoppt anhand der Zeitgrenze bei alten Nachrichten', () => {
    expect(
      shouldStopMailboxSync({
        forceFull: false,
        isInitialEmpty: true,
        batchNewCount: 30,
        batchSize: 30,
        fetchedUpTo: 30,
        hasMore: true,
        budget: archiveBudget,
        oldestBatchTimestampMs: now - 90 * day,
        nowMs: now,
      })
    ).toBe(true);
  });

  it('lädt weiter, solange neue Mails im Limit und innerhalb der Zeitgrenze liegen', () => {
    expect(
      shouldStopMailboxSync({
        forceFull: false,
        isInitialEmpty: true,
        batchNewCount: 50,
        batchSize: 50,
        fetchedUpTo: 50,
        hasMore: true,
        budget: getMailboxSyncBudget('inbox', 'smart'),
        oldestBatchTimestampMs: now - 5 * day,
        nowMs: now,
      })
    ).toBe(false);
  });

  it('ignoriert Limits bei forceFull', () => {
    expect(
      shouldStopMailboxSync({
        forceFull: true,
        isInitialEmpty: false,
        batchNewCount: 0,
        batchSize: 50,
        fetchedUpTo: 500,
        hasMore: true,
        budget: archiveBudget,
        oldestBatchTimestampMs: now - 400 * day,
        nowMs: now,
      })
    ).toBe(false);
  });
});

describe('detectMobileDataSaver', () => {
  it('returns true immediately when powerSaver is enabled', () => {
    expect(detectMobileDataSaver(true)).toBe(true);
  });

  it('detects saveData and cellular connections via navigator.connection', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    try {
      Object.defineProperty(globalThis, 'navigator', {
        value: {connection: {saveData: true, type: 'wifi'}},
        configurable: true,
      });
      expect(detectMobileDataSaver(false)).toBe(true);

      Object.defineProperty(globalThis, 'navigator', {
        value: {connection: {saveData: false, type: 'cellular'}},
        configurable: true,
      });
      expect(detectMobileDataSaver(false)).toBe(true);

      Object.defineProperty(globalThis, 'navigator', {
        value: {connection: {saveData: false, type: 'wifi'}},
        configurable: true,
      });
      expect(detectMobileDataSaver(false)).toBe(false);

      Object.defineProperty(globalThis, 'navigator', {
        value: {},
        configurable: true,
      });
      expect(detectMobileDataSaver(false)).toBe(false);
    } finally {
      if (original) Object.defineProperty(globalThis, 'navigator', original);
    }
  });
});

describe('dataSaver budget capping and ordering fallback', () => {
  it('caps batchSize and bodyBytes on full depth when dataSaver is active', () => {
    const budget = getMailboxSyncBudget('inbox', 'full', {dataSaver: true});
    expect(budget.batchSize).toBeLessThanOrEqual(25);
    expect(budget.bodyBytes).toBeLessThanOrEqual(65_536);
    expect(budget.initialLimit).toBe(2000);
  });

  it('places junk/trash/other mailboxes after archive during sync ordering', () => {
    const ordered = orderMailboxesForSync(
      [
        {path: 'Trash', name: 'Papierkorb', role: 'trash', target: 'trash', enabled: true},
        {path: 'Archive', name: 'Archiv', role: 'archive', target: 'archive', enabled: true},
        {path: 'INBOX', name: 'Posteingang', role: 'inbox', target: 'inbox', enabled: true},
      ],
      'inbox'
    );
    expect(ordered.map((m) => m.path)).toEqual(['INBOX', 'Archive', 'Trash']);
  });
});

describe('getMailboxHierarchy', () => {
  it('erkennt Posteingang und Top-Level-Ordner als Tiefe 0', () => {
    expect(getMailboxHierarchy({path: 'INBOX', name: 'Posteingang'})).toEqual({
      depth: 0,
      displayName: 'Posteingang',
      parentPath: null,
      isSubfolder: false,
    });
    expect(getMailboxHierarchy({path: 'Projekte', name: 'Projekte', delimiter: '/'})).toEqual({
      depth: 0,
      displayName: 'Projekte',
      parentPath: null,
      isSubfolder: false,
    });
  });

  it('berechnet Tiefe, Elternpfad und Anzeigename bei "/" und "." Trennzeichen', () => {
    expect(getMailboxHierarchy({path: 'Projekte/2026/Kunden', name: 'Projekte/2026/Kunden', delimiter: '/'})).toEqual({
      depth: 2,
      displayName: 'Kunden',
      parentPath: 'Projekte/2026',
      isSubfolder: true,
    });
    expect(getMailboxHierarchy({path: 'INBOX.Arbeit.Vertr&AOQ-ge', name: 'INBOX.Arbeit.Vertr&AOQ-ge', delimiter: '.'})).toEqual({
      depth: 2,
      displayName: 'Verträge',
      parentPath: 'INBOX.Arbeit',
      isSubfolder: true,
    });
  });

  it('fällt ohne explizites Trennzeichen auf "/" im Namen zurück', () => {
    expect(getMailboxHierarchy({path: 'Rechnungen/2026', name: 'Rechnungen/2026'})).toEqual({
      depth: 1,
      displayName: '2026',
      parentPath: 'Rechnungen',
      isSubfolder: true,
    });
  });
});

describe('sortMailboxesHierarchically & getNavCustomMailboxes', () => {
  const tree: SyncMailbox[] = [
    {path: 'Zeta', name: 'Zeta', role: 'other', target: 'archive', enabled: true, delimiter: '/'},
    {path: 'Arbeit/Kunden', name: 'Arbeit/Kunden', role: 'other', target: 'archive', enabled: true, delimiter: '/'},
    {path: 'INBOX', name: 'Posteingang', role: 'inbox', target: 'inbox', enabled: true, delimiter: '/'},
    {path: 'Sent', name: 'Gesendet', role: 'sent', target: 'sent', enabled: true, delimiter: '/'},
    {path: 'Arbeit', name: 'Arbeit', role: 'other', target: 'archive', enabled: true, delimiter: '/'},
    {path: 'INBOX/Steuern', name: 'INBOX/Steuern', role: 'other', target: 'archive', enabled: true, delimiter: '/'},
    {path: 'Trash', name: 'Papierkorb', role: 'trash', target: 'trash', enabled: false, delimiter: '/'},
  ];

  it('sortiert Unterordner direkt unter ihren Elternordner', () => {
    const sorted = sortMailboxesHierarchically(tree).map((m) => m.path);
    expect(sorted.indexOf('Arbeit/Kunden')).toBeGreaterThan(sorted.indexOf('Arbeit'));
    expect(sorted.indexOf('Arbeit/Kunden')).toBeLessThan(sorted.indexOf('Zeta'));
    expect(sorted.indexOf('INBOX/Steuern')).toBeGreaterThan(sorted.indexOf('INBOX'));
  });

  it('liefert fürs Burgermenü nur eigene Ordner und Unterordner (ohne Top-Level-Standardordner)', () => {
    expect(getNavCustomMailboxes(undefined)).toEqual([]);
    expect(getNavCustomMailboxes(tree).map((m) => m.path)).toEqual([
      'INBOX/Steuern',
      'Arbeit',
      'Arbeit/Kunden',
      'Zeta',
    ]);
  });
});

describe('buildMailboxSettings mit autoEnableSubfolders', () => {
  it('aktiviert eigene Ordner & Unterordner automatisch, überspringt aber \\All, Junk und Papierkorb', () => {
    const listed = [
      box('INBOX', [], '.'),
      box('INBOX.Rechnungen', [], '.'),
      box('INBOX.Rechnungen.2026', [], '.'),
      box('Archive', ['\\Archive'], '.'),
      box('All Mail', ['\\All'], '.'),
      box('Trash', ['\\Trash'], '.'),
      box('Spam', ['\\Junk'], '.'),
      box('Projekte', [], '.'),
    ];
    const existing: SyncMailbox[] = [
      {path: 'Projekte', name: 'Projekte', role: 'other', target: 'archive', enabled: false, delimiter: '.'},
    ];
    const result = buildMailboxSettings(listed, existing, {autoEnableSubfolders: true});
    const byPath = new Map(result.map((m) => [m.path, m]));

    expect(byPath.get('INBOX.Rechnungen')).toMatchObject({enabled: true, delimiter: '.'});
    expect(byPath.get('INBOX.Rechnungen.2026')).toMatchObject({enabled: true, delimiter: '.'});
    expect(byPath.get('All Mail')?.enabled).toBe(false);
    expect(byPath.get('Trash')?.enabled).toBe(false);
    expect(byPath.get('Spam')?.enabled).toBe(false);
    // Nutzerentscheidung bleibt erhalten
    expect(byPath.get('Projekte')?.enabled).toBe(false);
  });
});

describe('resolvePullRefreshTarget', () => {
  it('aktualisiert bei geöffnetem Unterordner nur diesen Ordner und dieses Konto', () => {
    expect(
      resolvePullRefreshTarget({
        activeAccountId: 'acc1',
        activeFolder: 'archive',
        activeMailbox: {accountId: 'acc1', path: 'Arbeit/Kunden', name: 'Kunden'},
        folderLabel: 'Kunden',
      })
    ).toEqual({
      accountId: 'acc1',
      mailboxPath: 'Arbeit/Kunden',
      folderOnly: 'archive',
      label: 'Kunden',
    });
  });

  it('aktualisiert bei logischem Ordner nur diesen Ordner', () => {
    expect(
      resolvePullRefreshTarget({
        activeAccountId: 'all',
        activeFolder: 'sent',
        folderLabel: 'Gesendet',
      })
    ).toEqual({
      accountId: undefined,
      folderOnly: 'sent',
      label: 'Gesendet',
    });
  });

  it('fällt bei virtuellen Ansichten (Markiert, Rechnungen) auf den Posteingang zurück', () => {
    expect(
      resolvePullRefreshTarget({
        activeAccountId: 'acc2',
        activeFolder: 'starred',
        folderLabel: 'Markiert',
      })
    ).toEqual({
      accountId: 'acc2',
      folderOnly: 'inbox',
      label: 'Posteingang',
    });
    expect(
      resolvePullRefreshTarget({
        activeAccountId: 'all',
        activeFolder: 'invoices',
        folderLabel: 'Rechnungen',
      })
    ).toEqual({
      accountId: undefined,
      folderOnly: 'inbox',
      label: 'Posteingang',
    });
  });
});


describe('selectRefreshMailboxes', () => {
  const folders: SyncMailbox[] = [
    {path:'INBOX',name:'Posteingang',role:'inbox',target:'inbox',enabled:true},
    {path:'Sent',name:'Gesendet',role:'sent',target:'sent',enabled:true},
    {path:'Archive',name:'Archiv',role:'archive',target:'archive',enabled:true},
    {path:'Archive/2026',name:'2026',role:'other',target:'archive',enabled:true},
    {path:'Rechnungen',name:'Rechnungen',role:'other',target:'archive',enabled:true},
    {path:'Other',name:'Sonstiges',role:'other',target:'inbox',enabled:true},
  ];
  const paths = (list: SyncMailbox[]) => list.map(box => box.path);
  it('refreshes only the explicitly opened server folder', () => {
    expect(paths(selectRefreshMailboxes(folders, 'archive', 'Rechnungen'))).toEqual(['Rechnungen']);
    expect(paths(selectRefreshMailboxes(folders, 'archive', 'unknown'))).toEqual([]);
  });
  it('does not refresh all custom folders mapped to the archive', () => {
    expect(paths(selectRefreshMailboxes(folders, 'archive'))).toEqual(['Archive']);
    expect(paths(selectRefreshMailboxes(folders, 'sent'))).toEqual(['Sent']);
  });
  it('includes the physical Other folder only for an explicitly selected combined inbox scope', () => {
    expect(paths(selectRefreshMailboxes(folders, 'inbox'))).toEqual(['INBOX']);
    expect(paths(selectRefreshMailboxes(folders, 'inbox', undefined, 'Other'))).toEqual(['INBOX','Other']);
  });
});
