import {describe, expect, it} from 'vitest';
import {
  DEFAULT_MAIL_TEMPLATES,
  DEFAULT_VACATION_SETTINGS,
  UNDO_SEND_DELAY_OPTIONS,
  appendSignature,
  buildVacationReply,
  detectMissingAttachmentMention,
  isVacationActive,
  parseRecipientList,
  shouldSendVacationReply,
} from '../mailFeatures';
import type {MailMessage, VacationSettings} from '../../types/mail';

function makeMessage(overrides: Partial<MailMessage> = {}): MailMessage {
  return {
    id: 'imap-acc1-101',
    accountId: 'acc1',
    folder: 'inbox',
    category: 'relevant',
    categoryScore: 50,
    categoryReason: 'Test',
    categorySource: 'smart',
    fromName: 'Max Mustermann',
    fromEmail: 'max@example.com',
    toEmail: 'ich@example.com',
    subject: 'Projekt-Update',
    preview: 'Hallo, kurzes Update...',
    body: 'Hallo, kurzes Update zum Projekt.',
    receivedAt: '2026-12-21T10:00:00.000Z',
    isRead: false,
    isStarred: false,
    hasUnsubscribeHeader: false,
    attachments: [],
    ...overrides,
  };
}

function makeVacation(overrides: Partial<VacationSettings> = {}): VacationSettings {
  return {
    ...DEFAULT_VACATION_SETTINGS,
    enabled: true,
    ...overrides,
  };
}

describe('constants', () => {
  it('bietet sinnvolle Undo-Send-Verzögerungen inkl. Aus (0s)', () => {
    expect(UNDO_SEND_DELAY_OPTIONS).toEqual([0, 5, 10, 20]);
  });

  it('enthält deutsche Standard-Antwortvorlagen mit Titel und Text', () => {
    expect(DEFAULT_MAIL_TEMPLATES.length).toBeGreaterThanOrEqual(3);
    for (const tpl of DEFAULT_MAIL_TEMPLATES) {
      expect(tpl.id).toBeTruthy();
      expect(tpl.title.trim().length).toBeGreaterThan(0);
      expect(tpl.body.trim().length).toBeGreaterThan(0);
    }
  });
});

describe('appendSignature', () => {
  it('hängt Signatur mit RFC-Trenner "-- " an', () => {
    expect(appendSignature('Hallo Welt', 'Viele Grüße\nAnna', true)).toBe(
      'Hallo Welt\n\n-- \nViele Grüße\nAnna'
    );
  });

  it('lässt Text unverändert, wenn deaktiviert oder Signatur leer', () => {
    expect(appendSignature('Hallo Welt  ', 'Anna', false)).toBe('Hallo Welt');
    expect(appendSignature('Hallo Welt', '   ', true)).toBe('Hallo Welt');
  });

  it('verhindert doppelte Signatur', () => {
    const sig = 'Viele Grüße\nAnna';
    const once = appendSignature('Hallo', sig, true);
    expect(appendSignature(once, sig, true)).toBe(once);
  });

  it('verdoppelt "--" nicht, wenn die Signatur bereits damit beginnt', () => {
    expect(appendSignature('Hallo', '-- \nAnna', true)).toBe('Hallo\n\n-- \nAnna');
    expect(appendSignature('Hallo', '-- Anna', true)).toBe('Hallo\n\n-- Anna');
  });

  it('funktioniert auch bei leerem Nachrichtentext', () => {
    expect(appendSignature('', 'Anna', true)).toBe('-- \nAnna');
  });
});

describe('isVacationActive', () => {
  const dec21 = new Date(2026, 11, 21, 12, 0, 0);

  it('ist inaktiv, wenn undefined, deaktiviert oder ohne Text', () => {
    expect(isVacationActive(undefined, dec21)).toBe(false);
    expect(isVacationActive(makeVacation({enabled: false}), dec21)).toBe(false);
    expect(isVacationActive(makeVacation({body: '   '}), dec21)).toBe(false);
  });

  it('ist ohne Datumsbegrenzung aktiv', () => {
    expect(isVacationActive(makeVacation({startDate: '', endDate: ''}), dec21)).toBe(true);
  });

  it('prüft Start- und Enddatum inklusiv', () => {
    expect(isVacationActive(makeVacation({startDate: '2026-12-22'}), dec21)).toBe(false);
    expect(isVacationActive(makeVacation({startDate: '2026-12-21', endDate: '2026-12-21'}), dec21)).toBe(true);
    expect(isVacationActive(makeVacation({startDate: '2026-12-10', endDate: '2026-12-20'}), dec21)).toBe(false);
    expect(isVacationActive(makeVacation({startDate: '2026-12-10', endDate: '2026-12-31'}), dec21)).toBe(true);
  });

  it('ignoriert ungültige Datumsformate statt abzustürzen', () => {
    expect(isVacationActive(makeVacation({startDate: 'ungültig', endDate: '2026'}), dec21)).toBe(true);
  });
});

describe('shouldSendVacationReply', () => {
  const now = new Date(2026, 11, 21, 12, 0, 0);
  const known = new Set(['max@example.com']);

  it('erlaubt Antwort auf neue ungelesene Inbox-Mail', () => {
    const account = {email: 'ich@example.com', vacation: makeVacation()};
    expect(shouldSendVacationReply(makeMessage(), account, known, now)).toBe(true);
  });

  it('blockiert inaktive Abwesenheitsnotiz', () => {
    const account = {email: 'ich@example.com', vacation: makeVacation({enabled: false})};
    expect(shouldSendVacationReply(makeMessage(), account, known, now)).toBe(false);
  });

  it.each([
    ['bereits gelesen', {isRead: true}],
    ['nicht im Posteingang', {folder: 'sent' as const}],
    ['Newsletter (List-Unsubscribe)', {hasUnsubscribeHeader: true}],
    ['eigene Adresse', {fromEmail: 'ICH@example.com'}],
    ['leere Adresse', {fromEmail: ''}],
    ['no-reply Absender', {fromEmail: 'no-reply@shop.de'}],
    ['noreply Absender', {fromEmail: 'noreply@github.com'}],
    ['mailer-daemon', {fromEmail: 'mailer-daemon@mail.de'}],
    ['info@ Adresse', {fromEmail: 'info@service.de'}],
    ['Betreff Abwesenheitsnotiz', {subject: 'Abwesenheitsnotiz: Urlaub'}],
    ['Betreff Automatische Antwort', {subject: 'Automatische Antwort: Test'}],
    ['Betreff Out of Office', {subject: 'Out of Office: Back Monday'}],
    ['Betreff Auto-Reply', {subject: 'Auto-Reply: Ticket'}],
    ['Betreff Automatic Reply', {subject: 'Automatic reply: Hello'}],
  ])('blockiert %s', (_label, overrides) => {
    const account = {email: 'ich@example.com', vacation: makeVacation()};
    expect(shouldSendVacationReply(makeMessage(overrides), account, known, now)).toBe(false);
  });

  it('filtert unbekannte Absender bei onlyKnownContacts', () => {
    const account = {
      email: 'ich@example.com',
      vacation: makeVacation({onlyKnownContacts: true}),
    };
    expect(shouldSendVacationReply(makeMessage({fromEmail: 'max@example.com'}), account, known, now)).toBe(true);
    expect(shouldSendVacationReply(makeMessage({fromEmail: 'fremd@example.com'}), account, known, now)).toBe(false);
  });

  it('antwortet demselben Absender nur einmal (repliedSenders)', () => {
    const account = {
      email: 'ich@example.com',
      vacation: makeVacation({repliedSenders: ['MAX@example.com']}),
    };
    expect(shouldSendVacationReply(makeMessage(), account, known, now)).toBe(false);
  });
});

describe('buildVacationReply', () => {
  it('fügt Präfix und Kontosignatur hinzu', () => {
    const reply = buildVacationReply(makeMessage({subject: 'Rechnung'}), {
      signature: 'Anna Schmidt',
      vacation: makeVacation({subject: 'Bin im Urlaub', body: 'Bin bald zurück.'}),
    });
    expect(reply).toEqual({
      toEmail: 'max@example.com',
      subject: 'Bin im Urlaub: Rechnung',
      body: 'Bin bald zurück.\n\n-- \nAnna Schmidt',
    });
  });

  it('verwendet Standard-Präfix bei leerem Betreff und leerem Präfix', () => {
    const reply = buildVacationReply(makeMessage({subject: '   '}), {
      signature: '',
      vacation: makeVacation({subject: '  ', body: 'Nicht da.'}),
    });
    expect(reply).toEqual({
      toEmail: 'max@example.com',
      subject: 'Abwesenheitsnotiz',
      body: 'Nicht da.',
    });
  });
});

describe('detectMissingAttachmentMention', () => {
  it.each([
    ['', 'Die Rechnung findest du im Anhang.', 'im Anhang'],
    ['', 'Bitte siehe Anhang.', 'siehe Anhang'],
    ['', 'Ich habe das PDF angehängt.', 'angehängt'],
    ['', 'Datei ist angehaengt.', 'angehängt'],
    ['', 'Anbei der Vertrag.', 'anbei'],
    ['Vertrag beigefügt', 'Hallo!', 'beigefügt'],
    ['', 'Please find the invoice attached.', 'attached'],
    ['', 'Please see attachment for details.', 'see attachment'],
  ])('erkennt Hinweis in (%j, %j) -> %j', (subject, body, expected) => {
    expect(detectMissingAttachmentMention(subject, body)).toBe(expected);
  });

  it('gibt null zurück, wenn kein Anhang erwähnt wird', () => {
    expect(detectMissingAttachmentMention('Hallo', 'Wir sehen uns morgen um 10 Uhr.')).toBeNull();
  });

  it('ignoriert zitierte Zeilen (mit ">")', () => {
    const body = 'Alles klar, danke!\n\n> Die Datei liegt im Anhang.\n  > see attachment';
    expect(detectMissingAttachmentMention('Re: Datei', body)).toBeNull();
  });
});

describe('parseRecipientList', () => {
  it('akzeptiert leere Eingabe', () => {
    expect(parseRecipientList('   ')).toEqual({valid: true, addresses: []});
  });

  it('trennt Komma und Semikolon und entfernt Dubletten', () => {
    expect(parseRecipientList('a@example.com, b@example.de; A@example.com , ')).toEqual({
      valid: true,
      addresses: ['a@example.com', 'b@example.de'],
    });
  });

  it('meldet ungültige E-Mail-Adresse', () => {
    const res = parseRecipientList('ok@example.com, kaputt-adresse');
    expect(res.valid).toBe(false);
    expect(res.addresses).toEqual([]);
    expect(res.invalidAddress).toBe('kaputt-adresse');
  });
});
