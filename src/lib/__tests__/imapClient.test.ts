// @vitest-environment jsdom
import {beforeEach, describe, expect, it, vi} from 'vitest';

const h = vi.hoisted(() => ({
  isNative: false,
  native: {
    verifyImap: vi.fn(),
    verifySmtp: vi.fn(),
    fetchInbox: vi.fn(),
    fetchMessage: vi.fn(),
    searchMailbox: vi.fn(),
    configureBackgroundSync: vi.fn(),
    listFolders: vi.fn(),
    applyActions: vi.fn(),
    sendMail: vi.fn(),
    setSystemBarTheme: vi.fn(),
    getSystemPermissionsStatus: vi.fn(),
    openNotificationSettings: vi.fn(),
    openBatterySettings: vi.fn(),
  },
  store: new Map<string, unknown>(),
  encryptionSupported: true,
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {isNativePlatform: () => h.isNative},
  registerPlugin: () => h.native,
}));

vi.mock('../secureStorage', () => ({
  isEncryptionSupported: () => h.encryptionSupported,
  loadEncrypted: async (key: string) => (h.store.has(key) ? structuredClone(h.store.get(key)) : null),
  saveEncrypted: async (key: string, value: unknown) => {
    h.store.set(key, structuredClone(value));
  },
}));

import {
  configureBackgroundSync,
  decodeMimeWords,
  applyServerActions,
  deleteAccountCredentials,
  extractMimeContent,
  fetchFullMessage,
  fetchRealInbox,
  getNativeSystemPermissionsStatus,
  listMailboxes,
  loadAccountCredentials,
  openNativeBatterySettings,
  openNativeNotificationSettings,
  saveAccountCredentials,
  searchServerMailbox,
  sendRealMail,
  setNativeSystemBarTheme,
  verifyImapLogin,
  verifySmtpLogin,
} from '../imapClient';

const imapReq = {imapHost: 'imap.example.com', imapPort: 993, username: 'u', password: 'p'};
const smtpReq = {smtpHost: 'smtp.example.com', smtpPort: 465, username: 'u', password: 'p'};
const mailReq = {
  ...smtpReq,
  fromEmail: 'a@example.com',
  fromName: 'A',
  toEmail: 'b@example.com',
  subject: 'S',
  body: 'B',
};

const jsonResponse = (data: unknown, status = 200, type = 'application/json') =>
  ({
    ok: status >= 200 && status < 300,
    status,
    headers: {get: (k: string) => (k.toLowerCase() === 'content-type' ? type : null)},
    json: async () => data,
  }) as unknown as Response;

const fetchMock = vi.fn();

beforeEach(() => {
  h.isNative = false;
  h.encryptionSupported = true;
  h.store.clear();
  vi.clearAllMocks();
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
});

describe('decodeMimeWords', () => {
  it.each([
    ['', ''],
    ['Klartext', 'Klartext'],
    ['=?UTF-8?B?SGFsbG8gV2VsdA==?=', 'Hallo Welt'],
    ['=?UTF-8?Q?Gr=C3=BC=C3=9Fe?=', 'Grüße'],
    ['=?utf-8?q?Hallo_Welt?=', 'Hallo Welt'],
    ['=?ISO-8859-1?Q?M=FCller?=', 'Müller'],
    ['=?iso-8859-1?B?TfxsbGVy?=', 'Müller'],
    ['=?windows-1252?Q?=80_5?=', '€ 5'],
    ['=?UTF-8?Q?Hallo?= =?UTF-8?Q?Welt?=', 'HalloWelt'],
    ['Re: =?UTF-8?Q?=C3=84rger?= im Büro', 'Re: Ärger im Büro'],
    ['=?unbekannt?Q?abc?=', 'abc'],
    ['=?UTF-8?B??=', ''],
  ])('%j -> %j', (input, expected) => {
    expect(decodeMimeWords(input)).toBe(expected);
  });
});

describe('fetchRealInbox: Mail-Parser (Web-Pfad)', () => {
  const item = (rawHeaders: string, rawBody: string, extra: Record<string, unknown> = {}) => ({
    uid: '1',
    isRead: false,
    rawHeaders,
    rawBody,
    ...extra,
  });
  const fetchOne = async (rawHeaders: string, rawBody: string, extra: Record<string, unknown> = {}) => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ok: true, items: [item(rawHeaders, rawBody, extra)]}));
    const res = await fetchRealInbox(imapReq);
    expect(res.ok).toBe(true);
    return res.messages[0];
  };

  it('liest einfache Textmails', async () => {
    const m = await fetchOne(
      'From: Erika Muster <erika@example.com>\r\nTo: Ich <ich@example.com>\r\nCc: Dritter <c@example.com>\r\nSubject: Hallo\r\nDate: Wed, 17 Jun 2026 10:00:00 +0000\r\n',
      'Hallo Welt',
      {isRead: true}
    );
    expect(m).toMatchObject({
      uid: '1',
      fromName: 'Erika Muster',
      fromEmail: 'erika@example.com',
      toEmail: 'ich@example.com',
      cc: 'c@example.com',
      subject: 'Hallo',
      body: 'Hallo Welt',
      receivedAt: '2026-06-17T10:00:00.000Z',
      isRead: true,
      hasUnsubscribeHeader: false,
      hasExternalImages: false,
    });
    expect(m.bodyHtml).toBeUndefined();
  });

  it('dekodiert Betreff und Namen', async () => {
    const m = await fetchOne(
      'From: =?UTF-8?Q?J=C3=BCrgen_M=C3=BCller?= <j@example.com>\r\nSubject: =?UTF-8?B?w5xiZXJyYXNjaHVuZw==?=\r\n',
      'x'
    );
    expect(m.fromName).toBe('Jürgen Müller');
    expect(m.subject).toBe('Überraschung');
  });

  it.each([
    ['From: max@example.com', 'max', 'max@example.com'],
    ['From: "Max M." <max@example.com>', 'Max M.', 'max@example.com'],
    ["From: 'Max' <max@example.com>", 'Max', 'max@example.com'],
    ['From: <max@example.com>', 'max', 'max@example.com'],
    ['From: ', 'Unbekannt', ''],
  ])('Absender %j', async (header, name, email) => {
    const m = await fetchOne(`${header}\r\n`, 'x');
    expect(m.fromName).toBe(name);
    expect(m.fromEmail).toBe(email);
  });

  it('nutzt Platzhalter für fehlenden Betreff und Text', async () => {
    const m = await fetchOne('From: a@example.com\r\n', '');
    expect(m.subject).toBe('(Ohne Betreff)');
    expect(m.body).toBe('(Kein darstellbarer Textinhalt)');
  });

  it('faltet mehrzeilige Header', async () => {
    const m = await fetchOne('From: a@example.com\r\nSubject: Sehr langer\r\n Betreff\r\n\tüber zwei Zeilen\r\n', 'x');
    expect(m.subject).toBe('Sehr langer Betreff über zwei Zeilen');
  });

  it('nimmt bei ungültigem Datum die aktuelle Zeit', async () => {
    const m = await fetchOne('From: a@example.com\r\nDate: kaputt\r\n', 'x');
    expect(Math.abs(Date.now() - Date.parse(m.receivedAt))).toBeLessThan(5000);
  });

  it('erkennt List-Unsubscribe', async () => {
    const m = await fetchOne('From: a@example.com\r\nList-Unsubscribe: <mailto:x@example.com>\r\n', 'x');
    expect(m.hasUnsubscribeHeader).toBe(true);
  });

  it('dekodiert quoted-printable mit Charset', async () => {
    const m = await fetchOne(
      'From: a@example.com\r\nContent-Type: text/plain; charset=iso-8859-1\r\nContent-Transfer-Encoding: quoted-printable\r\n',
      'Gr=FC=DFe aus K=F6ln=\r\n!'
    );
    expect(m.body).toBe('Grüße aus Köln!');
  });

  it('dekodiert base64', async () => {
    const m = await fetchOne(
      'From: a@example.com\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n',
      'SGFsbG8g\r\nV2VsdCE='
    );
    expect(m.body).toBe('Hallo Welt!');
  });

  it('liest multipart/alternative und bevorzugt Text für body, HTML separat', async () => {
    const body = [
      '--B1',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Nur Text',
      '--B1',
      'Content-Type: text/html; charset=utf-8',
      '',
      '<p>Mit <b>HTML</b></p>',
      '--B1--',
      '',
    ].join('\r\n');
    const m = await fetchOne('From: a@example.com\r\nContent-Type: multipart/alternative; boundary="B1"\r\n', body);
    expect(m.body).toBe('Nur Text');
    expect(m.bodyHtml).toContain('<b>HTML</b>');
  });

  it('erzeugt Text aus HTML, wenn kein Textteil existiert', async () => {
    const m = await fetchOne(
      'From: a@example.com\r\nContent-Type: text/html; charset=utf-8\r\n',
      '<style>p{}</style><p>Hallo&nbsp;Welt &amp; B&uuml;ro&hellip; &#65;&#x42; &unbekannt;</p><div>Zeile<br>zwei</div>'
    );
    expect(m.body).toContain('Hallo Welt & Büro… AB &unbekannt;');
    expect(m.body).toContain('Zeile\nzwei');
    expect(m.body).not.toContain('p{}');
  });

  it('entfernt gefährliche Tags aus gespeichertem HTML', async () => {
    const m = await fetchOne(
      'From: a@example.com\r\nContent-Type: text/html\r\n',
      '<p>Hi</p><script>alert(1)</script><iframe src="x"></iframe><object data="x"></object><embed src="x"><applet code="x"></applet>'
    );
    expect(m.bodyHtml).toBe('<p>Hi</p>');
  });

  it('entfernt MSO-Blöcke und abgeschnittene Styles/Kommentare', async () => {
    const mso = await fetchOne(
      'From: a@example.com\r\nContent-Type: text/html\r\n',
      '<p>Sichtbar</p><!--[if mso]><p>Outlook</p><![endif]-->'
    );
    expect(mso.bodyHtml).toBe('<p>Sichtbar</p>');
    const trunc = await fetchOne('From: a@example.com\r\nContent-Type: text/html\r\n', '<p>Ende</p><style>p{color:');
    expect(trunc.bodyHtml).toBe('<p>Ende</p>');
    const comment = await fetchOne('From: a@example.com\r\nContent-Type: text/html\r\n', '<p>Ende</p><!-- offen');
    expect(comment.bodyHtml).toBe('<p>Ende</p>');
  });

  it('erkennt externe Bilder', async () => {
    const m = await fetchOne(
      'From: a@example.com\r\nContent-Type: text/html\r\n',
      '<p>x</p><img src="https://t.example.com/p.gif">'
    );
    expect(m.hasExternalImages).toBe(true);
  });

  it('löst cid:-Bilder zu data-URIs auf', async () => {
    const body = [
      '--B',
      'Content-Type: text/html',
      '',
      '<img src="cid:logo1">',
      '--B',
      'Content-Type: image/png',
      'Content-Transfer-Encoding: base64',
      'Content-ID: <logo1>',
      '',
      'AAAABBBB',
      '--B--',
    ].join('\r\n');
    const m = await fetchOne('From: a@example.com\r\nContent-Type: multipart/related; boundary=B\r\n', body);
    expect(m.bodyHtml).toContain('src="data:image/png;base64,AAAABBBB"');
    expect(m.hasExternalImages).toBe(false);
  });

  it('lässt unbekannte cid-Referenzen stehen', async () => {
    const m = await fetchOne('From: a@example.com\r\nContent-Type: text/html\r\n', '<img src="cid:fehlt">');
    expect(m.bodyHtml).toContain('cid:fehlt');
  });

  it('überspringt Anhänge', async () => {
    const body = [
      '--B',
      'Content-Type: text/plain',
      '',
      'Text',
      '--B',
      'Content-Type: text/plain',
      'Content-Disposition: attachment; filename="a.txt"',
      '',
      'GEHEIMER ANHANG, LÄNGER ALS DER TEXT DAVOR',
      '--B--',
    ].join('\r\n');
    const m = await fetchOne('From: a@example.com\r\nContent-Type: multipart/mixed; boundary=B\r\n', body);
    expect(m.body).toBe('Text');
  });

  it('findet verschachtelte Multiparts', async () => {
    const body = [
      '--OUT',
      'Content-Type: multipart/alternative; boundary="IN"',
      '',
      '--IN',
      'Content-Type: text/plain',
      '',
      'Innen',
      '--IN--',
      '--OUT--',
    ].join('\r\n');
    const m = await fetchOne('From: a@example.com\r\nContent-Type: multipart/mixed; boundary="OUT"\r\n', body);
    expect(m.body).toBe('Innen');
  });

  it('findet die Boundary auch ohne Header (Fallback)', async () => {
    const body = ['Content-Type: multipart/mixed; boundary="X"', '', '--X', 'Content-Type: text/plain', '', 'Fallback', '--X--'].join('\r\n');
    const m = await fetchOne('From: a@example.com\r\n', body);
    expect(m.body).toContain('Fallback');
  });

  it('stuft Text mit HTML-Inhalt ohne Content-Type als HTML ein', async () => {
    const m = await fetchOne('From: a@example.com\r\n', '<!DOCTYPE html><html><body><p>Hallo</p></body></html>');
    expect(m.bodyHtml).toContain('<p>Hallo</p>');
    expect(m.body).toContain('Hallo');
  });

  it('dekodiert quoted-printable auch ohne Transfer-Encoding-Header', async () => {
    const m = await fetchOne('From: a@example.com\r\nContent-Type: text/plain; charset=utf-8\r\n', 'Gr=C3=BC=C3=9Fe');
    expect(m.body).toBe('Grüße');
  });

  it('begrenzt Textlänge auf 12.000 Zeichen', async () => {
    const m = await fetchOne('From: a@example.com\r\n', 'a'.repeat(50_000));
    expect(m.body.length).toBe(12_000);
  });

  it('übersteht kaputte Eingaben', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ok: true, items: [{uid: '9', isRead: false, rawHeaders: '', rawBody: ''}, {uid: '10'}]})
    );
    const res = await fetchRealInbox(imapReq);
    expect(res.messages).toHaveLength(2);
    expect(res.messages[1].subject).toBe('(Ohne Betreff)');
  });
});

describe('fetchRealInbox: Web-Antworten', () => {
  it('übergibt Standard-Limit und -Offset und liefert Paging-Infos', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ok: true, message: 'ok!', inboxTotal: 10, totalUids: 20, hasMore: true, nextOffset: 50, items: []})
    );
    const res = await fetchRealInbox(imapReq);
    expect(res).toMatchObject({ok: true, status: 'ok', message: 'ok!', inboxTotal: 10, totalUids: 20, hasMore: true, nextOffset: 50, messages: []});
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/imap/fetch');
    const sent = JSON.parse(init.body);
    expect(sent).toMatchObject({limit: 50, offset: 0, imapHost: 'imap.example.com'});
    expect(init.headers['X-Requested-With']).toBe('FokusMail');
  });

  it('akzeptiert eigenes Limit und Offset', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ok: true}));
    await fetchRealInbox({...imapReq, limit: 5, offset: 10});
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({limit: 5, offset: 10});
  });

  it('ignoriert ungültige Zahlen und fehlende Items', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ok: true, inboxTotal: 'x', items: 'kaputt'}));
    const res = await fetchRealInbox(imapReq);
    expect(res.inboxTotal).toBeUndefined();
    expect(res.hasMore).toBe(false);
    expect(res.messages).toEqual([]);
  });

  it('401 und AUTH_FAILED ergeben auth_failed', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ok: false, message: 'Nope'}, 401));
    expect(await fetchRealInbox(imapReq)).toMatchObject({ok: false, status: 'auth_failed', message: 'Nope'});
    fetchMock.mockResolvedValueOnce(jsonResponse({ok: false, code: 'AUTH_FAILED'}, 200));
    expect((await fetchRealInbox(imapReq)).status).toBe('auth_failed');
  });

  it('sonstige Fehler ergeben server_error', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ok: false}, 500));
    const res = await fetchRealInbox(imapReq);
    expect(res.status).toBe('server_error');
    expect(res.message).toContain('Posteingang');
  });

  it('kein JSON ergibt offline_no_server', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse('<html>', 200, 'text/html'));
    expect((await fetchRealInbox(imapReq)).status).toBe('offline_no_server');
  });

  it('Netzwerkfehler ergeben offline_no_server', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect((await fetchRealInbox(imapReq)).status).toBe('offline_no_server');
  });

  it('Abbruch ergibt Zeitüberschreitung', async () => {
    fetchMock.mockRejectedValueOnce(new DOMException('aborted', 'AbortError'));
    const res = await fetchRealInbox(imapReq);
    expect(res.status).toBe('server_error');
    expect(res.message).toContain('Zeitüberschreitung');
  });

  it('bricht nach 30 Sekunden ab', async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockImplementationOnce(
        (_url: string, init: RequestInit) =>
          new Promise((_res, rej) => {
            init.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
          })
      );
      const p = fetchRealInbox(imapReq);
      await vi.advanceTimersByTimeAsync(30_001);
      expect((await p).message).toContain('Zeitüberschreitung');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('fetchRealInbox: Android (nativ)', () => {
  beforeEach(() => {
    h.isNative = true;
  });

  it('nutzt das native Modul und parst die Mails', async () => {
    h.native.fetchInbox.mockResolvedValueOnce({
      ok: true,
      inboxTotal: 3,
      totalUids: 3,
      hasMore: false,
      nextOffset: 3,
      items: [{uid: '7', isRead: true, rawHeaders: 'From: a@example.com\r\nSubject: Nativ\r\n', rawBody: 'Inhalt'}],
    });
    const res = await fetchRealInbox(imapReq);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(h.native.fetchInbox).toHaveBeenCalledWith(expect.objectContaining({host: 'imap.example.com', port: 993, limit: 50, offset: 0}));
    expect(res.messages[0]).toMatchObject({uid: '7', subject: 'Nativ', body: 'Inhalt', isRead: true});
    expect(res.nextOffset).toBe(3);
  });

  it('mappt AUTH_FAILED', async () => {
    h.native.fetchInbox.mockResolvedValueOnce({ok: false, code: 'AUTH_FAILED', message: 'Falsch'});
    expect(await fetchRealInbox(imapReq)).toMatchObject({ok: false, status: 'auth_failed', message: 'Falsch', messages: []});
  });

  it('mappt andere Codes auf server_error mit Standardtext', async () => {
    h.native.fetchInbox.mockResolvedValueOnce({ok: false, code: 'TIMEOUT'});
    const res = await fetchRealInbox(imapReq);
    expect(res.status).toBe('server_error');
    expect(res.message).toContain('Abruf');
  });

  it('fängt Ausnahmen des Moduls ab', async () => {
    h.native.fetchInbox.mockRejectedValueOnce(new Error('boom'));
    expect((await fetchRealInbox(imapReq)).status).toBe('server_error');
  });
});

describe('verifyImapLogin', () => {
  it('Web: Erfolg mit Postfach-Zahlen', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ok: true, inboxTotal: 5, inboxUnseen: 2}));
    expect(await verifyImapLogin(imapReq)).toMatchObject({ok: true, status: 'verified', inboxTotal: 5, inboxUnseen: 2});
    expect(fetchMock.mock.calls[0][0]).toBe('/api/imap/verify');
  });

  it.each([
    [jsonResponse({ok: false}, 401), 'auth_failed'],
    [jsonResponse({ok: false, code: 'AUTH_FAILED'}, 200), 'auth_failed'],
    [jsonResponse({ok: false}, 502), 'server_error'],
    [jsonResponse('x', 200, 'text/html'), 'offline_no_server'],
  ])('Web: Antwort -> %s', async (response, status) => {
    fetchMock.mockResolvedValueOnce(response);
    expect((await verifyImapLogin(imapReq)).status).toBe(status);
  });

  it('Web: Abbruch und Netzwerkfehler', async () => {
    fetchMock.mockRejectedValueOnce(new DOMException('x', 'AbortError'));
    expect((await verifyImapLogin(imapReq)).message).toContain('Zeitüberschreitung');
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    expect((await verifyImapLogin(imapReq)).status).toBe('offline_no_server');
  });

  it('Nativ: Erfolg, Auth-Fehler, anderer Fehler, Ausnahme', async () => {
    h.isNative = true;
    h.native.verifyImap.mockResolvedValueOnce({ok: true, inboxTotal: 1, inboxUnseen: 0});
    expect(await verifyImapLogin(imapReq)).toMatchObject({ok: true, status: 'verified', inboxTotal: 1, inboxUnseen: 0});
    h.native.verifyImap.mockResolvedValueOnce({ok: false, code: 'AUTH_FAILED'});
    expect((await verifyImapLogin(imapReq)).status).toBe('auth_failed');
    h.native.verifyImap.mockResolvedValueOnce({ok: false, code: 'X', message: 'Kaputt'});
    expect(await verifyImapLogin(imapReq)).toMatchObject({status: 'server_error', message: 'Kaputt'});
    h.native.verifyImap.mockRejectedValueOnce(new Error('boom'));
    expect((await verifyImapLogin(imapReq)).status).toBe('server_error');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('verifySmtpLogin', () => {
  it('Web: Erfolg, Auth-Fehler, Serverfehler, kein JSON, Netzwerk, Abbruch', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ok: true}));
    expect(await verifySmtpLogin(smtpReq)).toMatchObject({ok: true, status: 'verified'});
    expect(fetchMock.mock.calls[0][0]).toBe('/api/smtp/verify');
    fetchMock.mockResolvedValueOnce(jsonResponse({ok: false}, 401));
    expect((await verifySmtpLogin(smtpReq)).status).toBe('auth_failed');
    fetchMock.mockResolvedValueOnce(jsonResponse({ok: false}, 500));
    expect((await verifySmtpLogin(smtpReq)).status).toBe('server_error');
    fetchMock.mockResolvedValueOnce(jsonResponse('x', 200, 'text/plain'));
    expect((await verifySmtpLogin(smtpReq)).status).toBe('offline_no_server');
    fetchMock.mockRejectedValueOnce(new Error('x'));
    expect((await verifySmtpLogin(smtpReq)).status).toBe('offline_no_server');
    fetchMock.mockRejectedValueOnce(new DOMException('x', 'AbortError'));
    expect((await verifySmtpLogin(smtpReq)).message).toContain('Zeitüberschreitung');
  });

  it('Nativ: alle Zweige', async () => {
    h.isNative = true;
    h.native.verifySmtp.mockResolvedValueOnce({ok: true});
    expect((await verifySmtpLogin(smtpReq)).ok).toBe(true);
    h.native.verifySmtp.mockResolvedValueOnce({ok: false, code: 'AUTH_FAILED'});
    expect((await verifySmtpLogin(smtpReq)).status).toBe('auth_failed');
    h.native.verifySmtp.mockResolvedValueOnce({ok: false});
    expect((await verifySmtpLogin(smtpReq)).status).toBe('server_error');
    h.native.verifySmtp.mockRejectedValueOnce(new Error('x'));
    expect((await verifySmtpLogin(smtpReq)).status).toBe('server_error');
  });
});

describe('sendRealMail', () => {
  it('Web: Erfolg sendet alle Felder', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ok: true, message: 'Raus'}));
    expect(await sendRealMail(mailReq)).toEqual({ok: true, status: 'sent', message: 'Raus'});
    expect(fetchMock.mock.calls[0][0]).toBe('/api/smtp/send');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({toEmail: 'b@example.com', subject: 'S'});
  });

  it('Web: Fehlerfälle', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ok: false}, 401));
    expect((await sendRealMail(mailReq)).status).toBe('auth_failed');
    fetchMock.mockResolvedValueOnce(jsonResponse({ok: false, message: 'Voll'}, 500));
    expect(await sendRealMail(mailReq)).toMatchObject({status: 'server_error', message: 'Voll'});
    fetchMock.mockResolvedValueOnce(jsonResponse('x', 200, 'text/html'));
    expect((await sendRealMail(mailReq)).status).toBe('offline_no_server');
    fetchMock.mockRejectedValueOnce(new Error('x'));
    expect((await sendRealMail(mailReq)).status).toBe('offline_no_server');
    fetchMock.mockRejectedValueOnce(new DOMException('x', 'AbortError'));
    expect((await sendRealMail(mailReq)).message).toContain('Zeitüberschreitung');
  });

  it('Nativ: Erfolg, Auth-Fehler, Fehler, Ausnahme', async () => {
    h.isNative = true;
    h.native.sendMail.mockResolvedValueOnce({ok: true});
    expect(await sendRealMail(mailReq)).toMatchObject({ok: true, status: 'sent'});
    expect(h.native.sendMail).toHaveBeenCalledWith(expect.objectContaining({host: 'smtp.example.com', toEmail: 'b@example.com'}));
    h.native.sendMail.mockResolvedValueOnce({ok: false, code: 'AUTH_FAILED'});
    expect((await sendRealMail(mailReq)).status).toBe('auth_failed');
    h.native.sendMail.mockResolvedValueOnce({ok: false});
    expect((await sendRealMail(mailReq)).status).toBe('server_error');
    h.native.sendMail.mockRejectedValueOnce(new Error('x'));
    expect((await sendRealMail(mailReq)).status).toBe('server_error');
  });
});

describe('native System-Helfer', () => {
  it('tun im Web nichts', async () => {
    await setNativeSystemBarTheme(true);
    await openNativeNotificationSettings();
    await openNativeBatterySettings();
    expect(await getNativeSystemPermissionsStatus()).toBeNull();
    expect(h.native.setSystemBarTheme).not.toHaveBeenCalled();
    expect(h.native.openNotificationSettings).not.toHaveBeenCalled();
  });

  it('rufen auf Android das Modul auf und schlucken Fehler', async () => {
    h.isNative = true;
    await setNativeSystemBarTheme(true);
    expect(h.native.setSystemBarTheme).toHaveBeenCalledWith({isDark: true});
    await openNativeNotificationSettings();
    await openNativeBatterySettings();
    expect(h.native.openNotificationSettings).toHaveBeenCalled();
    expect(h.native.openBatterySettings).toHaveBeenCalled();

    const status = {notifications: 'granted', ignoringBatteryOptimizations: true, apiLevel: 34};
    h.native.getSystemPermissionsStatus.mockResolvedValueOnce(status);
    expect(await getNativeSystemPermissionsStatus()).toEqual(status);

    h.native.setSystemBarTheme.mockRejectedValueOnce(new Error('alt'));
    h.native.openNotificationSettings.mockRejectedValueOnce(new Error('alt'));
    h.native.openBatterySettings.mockRejectedValueOnce(new Error('alt'));
    h.native.getSystemPermissionsStatus.mockRejectedValueOnce(new Error('alt'));
    await expect(setNativeSystemBarTheme(false)).resolves.toBeUndefined();
    await expect(openNativeNotificationSettings()).resolves.toBeUndefined();
    await expect(openNativeBatterySettings()).resolves.toBeUndefined();
    expect(await getNativeSystemPermissionsStatus()).toBeNull();
  });
});

describe('Zugangsdaten-Tresor', () => {
  it('speichert, lädt und löscht Zugangsdaten pro Konto', async () => {
    expect(await saveAccountCredentials('a1', 'u1', 'p1')).toBe(true);
    expect(await saveAccountCredentials('a2', 'u2', 'p2')).toBe(true);
    expect(await loadAccountCredentials('a1')).toMatchObject({username: 'u1', password: 'p1'});
    expect((await loadAccountCredentials('a1'))?.updatedAt).toMatch(/^\d{4}-/);
    expect(await loadAccountCredentials('unbekannt')).toBeNull();

    await deleteAccountCredentials('a1');
    expect(await loadAccountCredentials('a1')).toBeNull();
    expect(await loadAccountCredentials('a2')).toMatchObject({username: 'u2'});
  });

  it('überschreibt vorhandene Zugangsdaten', async () => {
    await saveAccountCredentials('a1', 'alt', 'alt');
    await saveAccountCredentials('a1', 'neu', 'neu');
    expect(await loadAccountCredentials('a1')).toMatchObject({username: 'neu', password: 'neu'});
  });

  it('speichert nichts, wenn Verschlüsselung fehlt', async () => {
    h.encryptionSupported = false;
    expect(await saveAccountCredentials('a1', 'u', 'p')).toBe(false);
    expect(h.store.size).toBe(0);
  });

  it('Löschen ohne Eintrag ändert nichts', async () => {
    await deleteAccountCredentials('a1');
    expect(h.store.size).toBe(0);
    await saveAccountCredentials('a2', 'u', 'p');
    await deleteAccountCredentials('a1');
    expect(await loadAccountCredentials('a2')).not.toBeNull();
  });
});

describe('Ordner (mailbox)', () => {
  it('Abruf: sendet standardmäßig INBOX, sonst den gewählten Ordner (Web)', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ok: true, items: []}));
    await fetchRealInbox(imapReq);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).mailbox).toBe('INBOX');
    await fetchRealInbox({...imapReq, mailbox: 'Gesendet'});
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).mailbox).toBe('Gesendet');
  });

  it('Abruf: übergibt den Ordner an das native Modul', async () => {
    h.isNative = true;
    h.native.fetchInbox.mockResolvedValue({ok: true, items: []});
    await fetchRealInbox({...imapReq, mailbox: 'Entw&APw-rfe'});
    expect(h.native.fetchInbox).toHaveBeenCalledWith(expect.objectContaining({mailbox: 'Entw&APw-rfe'}));
    await fetchRealInbox(imapReq);
    expect(h.native.fetchInbox).toHaveBeenLastCalledWith(expect.objectContaining({mailbox: 'INBOX'}));
  });

  describe('applyServerActions', () => {
    const req = {...imapReq, mailbox: 'INBOX', actions: [{op: 'delete' as const, uid: '1'}]};

    it('Web: liefert bereinigte Ergebnisse', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({
          ok: true,
          results: [{uid: '1', ok: true, newUid: 9}, {uid: 2, ok: false, code: 'NOT_FOUND'}, {uid: '3', ok: false}, {ok: true}, null],
        })
      );
      const res = await applyServerActions(req);
      expect(fetchMock.mock.calls[0][0]).toBe('/api/imap/actions');
      expect(res.ok).toBe(true);
      expect(res.results).toEqual([
        {uid: '1', ok: true, newUid: '9', code: 'OK'},
        {uid: '2', ok: false, newUid: undefined, code: 'NOT_FOUND'},
        {uid: '3', ok: false, newUid: undefined, code: 'FAILED'},
      ]);
    });

    it('Web: ungültige Ergebnisliste und Fehlerfälle', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse({ok: true, results: 'x'}));
      expect((await applyServerActions(req)).results).toEqual([]);
      fetchMock.mockResolvedValueOnce(jsonResponse({ok: false, message: 'Nein'}, 502));
      expect(await applyServerActions(req)).toMatchObject({ok: false, message: 'Nein'});
      fetchMock.mockResolvedValueOnce(jsonResponse('x', 200, 'text/html'));
      expect((await applyServerActions(req)).status).toBe('offline_no_server');
      fetchMock.mockRejectedValueOnce(new Error('x'));
      expect((await applyServerActions(req)).ok).toBe(false);
    });

    it('Nativ: Erfolg, Fehler, Ausnahme', async () => {
      h.isNative = true;
      h.native.applyActions.mockResolvedValueOnce({ok: true, results: [{uid: '1', ok: true}]});
      expect(await applyServerActions(req)).toMatchObject({ok: true, results: [{uid: '1', ok: true, code: 'OK'}]});
      h.native.applyActions.mockResolvedValueOnce({ok: false, code: 'AUTH_FAILED'});
      expect((await applyServerActions(req)).status).toBe('auth_failed');
      h.native.applyActions.mockRejectedValueOnce(new Error('boom'));
      expect((await applyServerActions(req)).ok).toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('listMailboxes', () => {
    it('Web: liefert bereinigte Ordner', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({
          ok: true,
          folders: [
            {path: 'INBOX', delimiter: '/', attributes: ['\\HasNoChildren']},
            {path: 'Sent', delimiter: null, attributes: ['\\Sent', 5]},
            {path: '', attributes: []},
            {delimiter: '/'},
            null,
          ],
        })
      );
      const res = await listMailboxes(imapReq);
      expect(fetchMock.mock.calls[0][0]).toBe('/api/imap/folders');
      expect(res).toMatchObject({ok: true, status: 'ok'});
      expect(res.mailboxes).toEqual([
        {path: 'INBOX', delimiter: '/', attributes: ['\\HasNoChildren']},
        {path: 'Sent', delimiter: null, attributes: ['\\Sent']},
      ]);
    });

    it('Web: ungültige Ordnerliste ergibt leere Liste', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse({ok: true, folders: 'kaputt'}));
      expect((await listMailboxes(imapReq)).mailboxes).toEqual([]);
    });

    it('Web: Fehlerfälle', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse({ok: false, message: 'Nein'}, 401));
      expect(await listMailboxes(imapReq)).toMatchObject({ok: false, status: 'auth_failed', message: 'Nein', mailboxes: []});
      fetchMock.mockResolvedValueOnce(jsonResponse({ok: false}, 502));
      expect((await listMailboxes(imapReq)).status).toBe('server_error');
      fetchMock.mockResolvedValueOnce(jsonResponse('x', 200, 'text/html'));
      expect((await listMailboxes(imapReq)).status).toBe('offline_no_server');
      fetchMock.mockRejectedValueOnce(new Error('x'));
      expect((await listMailboxes(imapReq)).status).toBe('offline_no_server');
      fetchMock.mockRejectedValueOnce(new DOMException('x', 'AbortError'));
      expect((await listMailboxes(imapReq)).message).toContain('Zeitüberschreitung');
    });

    it('Nativ: Erfolg, Auth-Fehler, Fehler, Ausnahme', async () => {
      h.isNative = true;
      h.native.listFolders.mockResolvedValueOnce({
        ok: true,
        folders: [{path: 'Drafts', attributes: ['\\Drafts']}],
      });
      expect((await listMailboxes(imapReq)).mailboxes).toEqual([
        {path: 'Drafts', delimiter: null, attributes: ['\\Drafts']},
      ]);
      h.native.listFolders.mockResolvedValueOnce({ok: false, code: 'AUTH_FAILED'});
      expect((await listMailboxes(imapReq)).status).toBe('auth_failed');
      h.native.listFolders.mockResolvedValueOnce({ok: false, code: 'X', message: 'Kaputt'});
      expect(await listMailboxes(imapReq)).toMatchObject({status: 'server_error', message: 'Kaputt'});
      h.native.listFolders.mockRejectedValueOnce(new Error('boom'));
      expect((await listMailboxes(imapReq)).status).toBe('server_error');
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('Anhänge, Vollständig laden, Server-Suche & Hintergrund-Sync', () => {
    it('extrahiert echte Anhänge inklusive RFC 5987 Dateinamen und Base64-Daten', () => {
      const body = [
        '--M',
        'Content-Type: text/plain; charset=utf-8',
        '',
        'Hallo',
        '--M',
        'Content-Type: application/pdf',
        "Content-Disposition: attachment; filename*=UTF-8''Rechnung%20M%C3%A4rz.pdf",
        'Content-Transfer-Encoding: base64',
        '',
        'JVBERi0xLjQK',
        '--M--',
      ].join('\r\n');
      const topHeaders = new Map([['content-type', 'multipart/mixed; boundary="M"']]);
      const metaOnly = extractMimeContent(topHeaders, body);
      expect(metaOnly.attachments).toHaveLength(1);
      expect(metaOnly.attachments[0]).toMatchObject({
        partIndex: 0,
        name: 'Rechnung März.pdf',
        mimeType: 'application/pdf',
      });
      expect(metaOnly.attachments[0].contentBase64).toBeUndefined();

      const full = extractMimeContent(topHeaders, body, {includeAttachmentData: true});
      expect(full.attachments[0].contentBase64).toBe('JVBERi0xLjQK');
    });

    it('fetchFullMessage nutzt Web-Endpunkt und parst Anhänge', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({
          ok: true,
          item: {
            uid: '5',
            isRead: true,
            rawHeaders: 'From: a@example.com\r\nSubject: Gross\r\nContent-Type: text/plain\r\n',
            rawBody: 'Voller Text',
            truncated: false,
            rawSizeBytes: 11,
          },
        })
      );
      const res = await fetchFullMessage({...imapReq, mailbox: 'INBOX', uid: '5'});
      expect(fetchMock.mock.calls[0][0]).toBe('/api/imap/fetch-message');
      expect(res.ok).toBe(true);
      expect(res.mail?.body).toBe('Voller Text');
    });

    it('searchServerMailbox liefert Treffer vom Web-Endpunkt', async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({
          ok: true,
          totalMatches: 1,
          items: [
            {
              uid: '42',
              isRead: false,
              rawHeaders: 'From: a@example.com\r\nSubject: Rechnung\r\n',
              rawBody: 'Details',
            },
          ],
        })
      );
      const res = await searchServerMailbox({
        ...imapReq,
        mailbox: 'INBOX',
        query: 'Rechnung',
      });
      expect(fetchMock.mock.calls[0][0]).toBe('/api/imap/search');
      expect(res.ok).toBe(true);
      expect(res.totalMatches).toBe(1);
      expect(res.messages[0].uid).toBe('42');
    });

    it('configureBackgroundSync ist im Web ein No-Op und ruft nativ das Plugin', async () => {
      expect(
        await configureBackgroundSync({enabled: true, intervalMinutes: 15, accounts: []})
      ).toBe(false);
      h.isNative = true;
      h.native.configureBackgroundSync.mockResolvedValueOnce({ok: true});
      expect(
        await configureBackgroundSync({enabled: true, intervalMinutes: 30, accounts: []})
      ).toBe(true);
      expect(h.native.configureBackgroundSync).toHaveBeenCalledWith({
        enabled: true,
        intervalMinutes: 30,
        accounts: [],
      });
    });
  });
});
