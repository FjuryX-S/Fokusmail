// @vitest-environment jsdom
import {describe, expect, it} from 'vitest';
import {
  analyzeMessageLocally,
  detectPhishingSignals,
  detectQuickPhishingLevel,
  extractAndAnalyzeLinks,
  getExternalImageWarning,
  getRegistrableDomain,
  inspectLinkSafety,
  isRiskyAttachment,
} from '../intelligence';
import type {MailMessage} from '../../types/mail';

let counter = 0;
const msg = (over: Partial<MailMessage> = {}): MailMessage =>
  ({
    id: `m${counter++}`,
    accountId: 'acc',
    fromName: 'Erika Muster',
    fromEmail: 'erika@example.com',
    toEmail: 'ich@example.com',
    subject: 'Hallo',
    preview: 'Vorschau',
    body: 'Ein ganz normaler Text.',
    receivedAt: '2026-06-17T10:00:00.000Z',
    folder: 'inbox',
    category: 'relevant',
    categoryScore: 0,
    categoryReason: '',
    categorySource: 'smart',
    isRead: false,
    isStarred: false,
    attachments: [],
    ...over,
  }) as MailMessage;

describe('getRegistrableDomain', () => {
  it.each([
    ['www.example.com', 'example.com'],
    ['a.b.c.example.org', 'example.org'],
    ['example.com', 'example.com'],
    ['localhost', 'localhost'],
    ['shop.example.co.uk', 'example.co.uk'],
    ['example.co.uk', 'example.co.uk'],
    ['mail.example.com.au', 'example.com.au'],
    ['EXAMPLE.COM.', 'example.com'],
    ['', ''],
    ['192.168.0.1', '192.168.0.1'],
    ['[::1]', '[::1]'],
  ])('%j -> %j', (host, expected) => {
    expect(getRegistrableDomain(host)).toBe(expected);
  });
});

describe('isRiskyAttachment', () => {
  const att = (name: string) => ({id: '1', name, sizeLabel: '1 KB', mimeType: 'application/octet-stream'});

  it.each(['setup.exe', 'run.BAT', 'x.scr', 'a.js', 'script.ps1', 'page.html', 'bild.svg', 'tool.jar', 'x.iso'])(
    '%s ist riskant',
    (name) => {
      const r = isRiskyAttachment(att(name));
      expect(r.risky).toBe(true);
      expect(r.reason).toContain('Dateityp');
    }
  );

  it.each(['a.zip', 'b.RAR', 'c.7z'])('Archiv %s ist riskant', (name) => {
    const r = isRiskyAttachment(att(name));
    expect(r.risky).toBe(true);
    expect(r.reason).toContain('Archiv');
  });

  it.each(['brief.pdf', 'foto.jpg', 'tabelle.xlsx', 'notiz.txt', 'exe', 'datei.exe.pdf', ''])(
    '%j ist unkritisch',
    (name) => {
      expect(isRiskyAttachment(att(name))).toEqual({risky: false});
    }
  );
});

describe('inspectLinkSafety', () => {
  it.each(['javascript:alert(1)', 'JavaScript:alert(1)', 'vbscript:x', 'data:text/html,<b>x', 'file:///etc/passwd', 'blob:abc'])(
    'blockiert Schema in %s',
    (url) => {
      const r = inspectLinkSafety(url);
      expect(r.risk).toBe('danger');
      expect(r.isBlockedScheme).toBe(true);
      expect(r.normalizedUrl).toBeNull();
    }
  );

  it.each(['mailto:a@b.de', 'tel:+4912345'])('%s ist sicher', (url) => {
    const r = inspectLinkSafety(url);
    expect(r.risk).toBe('safe');
    expect(r.normalizedUrl).toBe(url);
  });

  it('meldet unlesbare URLs als Vorsicht', () => {
    const r = inspectLinkSafety('das ist keine url');
    expect(r.risk).toBe('caution');
    expect(r.reasons[0]).toContain('Ungültiges');
  });

  it('blockiert fremde Protokolle wie ftp:', () => {
    const r = inspectLinkSafety('ftp://example.com/file');
    expect(r.risk).toBe('danger');
    expect(r.isBlockedScheme).toBe(true);
  });

  it('normale https-Links sind sicher', () => {
    const r = inspectLinkSafety('https://www.example.com/pfad?x=1', 'Hier klicken');
    expect(r.risk).toBe('safe');
    expect(r.reasons).toEqual([]);
    expect(r.hostname).toBe('www.example.com');
    expect(r.registrableDomain).toBe('example.com');
  });

  it('http ist Vorsicht, nicht Gefahr', () => {
    const r = inspectLinkSafety('http://example.com');
    expect(r.risk).toBe('caution');
    expect(r.isInsecureHttp).toBe(true);
  });

  it('erkennt IP-Adressen als Gefahr', () => {
    const r = inspectLinkSafety('https://203.0.113.5/login');
    expect(r.isIpAddress).toBe(true);
    expect(r.risk).toBe('danger');
  });

  it('erkennt IPv6-Hosts als IP-Adresse', () => {
    expect(inspectLinkSafety('https://[2001:db8::1]/x').isIpAddress).toBe(true);
  });

  it('erkennt @ in der URL', () => {
    const r = inspectLinkSafety('https://paypal.com@evil.example.org/x');
    expect(r.hasUserInfo).toBe(true);
    expect(r.risk).toBe('danger');
  });

  it('erkennt Punycode', () => {
    const r = inspectLinkSafety('https://xn--pypal-4ve.com/');
    expect(r.isPunycode).toBe(true);
    expect(r.risk).toBe('danger');
  });

  it('erkennt Kurzlinks', () => {
    const r = inspectLinkSafety('https://bit.ly/abc');
    expect(r.isShortener).toBe(true);
    expect(r.risk).toBe('caution');
  });

  it.each(['https://example.xyz', 'https://example.top', 'https://example.zip'])(
    'verdächtige Endung %s ist mindestens Vorsicht',
    (url) => {
      expect(inspectLinkSafety(url).risk).not.toBe('safe');
    }
  );

  it('warnt vor sehr vielen Subdomains', () => {
    const r = inspectLinkSafety('https://a.b.c.d.example.com/');
    expect(r.reasons.join(' ')).toContain('Subdomains');
  });

  it('erkennt Markenimitation in der Subdomain', () => {
    const r = inspectLinkSafety('https://paypal.login.evil-example.com/');
    expect(r.reasons.join(' ')).toContain('PayPal');
    expect(r.risk).toBe('danger');
  });

  it('echte Marken-Domain wird nicht beanstandet', () => {
    expect(inspectLinkSafety('https://www.paypal.com/signin').risk).toBe('safe');
    expect(inspectLinkSafety('https://www.sparkasse.de/').risk).toBe('safe');
  });

  describe('Linktext vs. Ziel', () => {
    it('erkennt abweichende Domain im Linktext (mit https://)', () => {
      const r = inspectLinkSafety('https://evil-example.com/x', 'https://www.sparkasse.de');
      expect(r.isMismatch).toBe(true);
      expect(r.risk).toBe('danger');
    });

    it('erkennt abweichende Domain im Linktext (ohne Schema)', () => {
      const r = inspectLinkSafety('https://evil-example.com/x', 'sparkasse.de/login');
      expect(r.isMismatch).toBe(true);
    });

    it('gleiche Domain ist kein Widerspruch', () => {
      const r = inspectLinkSafety('https://www.example.com/a', 'https://example.com');
      expect(r.isMismatch).toBe(false);
    });

    it('normaler Text ist kein Widerspruch', () => {
      expect(inspectLinkSafety('https://example.com', 'Jetzt ansehen').isMismatch).toBe(false);
    });

    it('Kurzlink als Linktext wird toleriert', () => {
      expect(inspectLinkSafety('https://example.com', 'https://bit.ly/x').isMismatch).toBe(false);
    });

    it('Leerzeichen im Linktext werden normalisiert', () => {
      const r = inspectLinkSafety('https://example.com', '  Jetzt \n  ansehen ');
      expect(r.visibleText).toBe('Jetzt ansehen');
    });
  });

  it('trimmt die URL und behandelt leere Eingaben', () => {
    expect(inspectLinkSafety('  https://example.com  ').rawUrl).toBe('https://example.com');
    expect(() => inspectLinkSafety('')).not.toThrow();
    expect(inspectLinkSafety('').risk).toBe('caution');
  });
});

describe('extractAndAnalyzeLinks', () => {
  it('findet Links im Klartext und entfernt Satzzeichen am Ende', () => {
    const r = extractAndAnalyzeLinks(msg({body: 'Siehe https://example.com/a, und (https://example.org/b).'}));
    const urls = r.map((x) => x.rawUrl).sort();
    expect(urls).toEqual(['https://example.com/a', 'https://example.org/b']);
  });

  it('findet Links in HTML samt Linktext', () => {
    const r = extractAndAnalyzeLinks(
      msg({body: '', bodyHtml: '<a href="https://evil-example.xyz/x">https://www.sparkasse.de</a>'})
    );
    expect(r).toHaveLength(1);
    expect(r[0].isMismatch).toBe(true);
  });

  it('ignoriert mailto und tel', () => {
    const r = extractAndAnalyzeLinks(
      msg({body: '', bodyHtml: '<a href="mailto:a@b.de">Mail</a><a href="tel:123">Tel</a>'})
    );
    expect(r).toEqual([]);
  });

  it('zählt denselben Link nicht doppelt', () => {
    const r = extractAndAnalyzeLinks(
      msg({body: 'https://example.com/x', bodyHtml: '<a href="https://example.com/x">https://example.com/x</a>'})
    );
    expect(r).toHaveLength(1);
  });

  it('sortiert gefährliche Links nach oben', () => {
    const r = extractAndAnalyzeLinks(msg({body: 'https://example.com/ok und https://203.0.113.5/x'}));
    expect(r[0].risk).toBe('danger');
    expect(r[r.length - 1].risk).toBe('safe');
  });

  it('begrenzt die Anzahl auf 40', () => {
    const body = Array.from({length: 80}, (_, i) => `https://example.com/p${i}`).join(' ');
    expect(extractAndAnalyzeLinks(msg({body})).length).toBeLessThanOrEqual(41);
  });

  it('liefert für leere Nachrichten eine leere Liste', () => {
    expect(extractAndAnalyzeLinks(msg({body: ''}))).toEqual([]);
  });

  it('ohne Link im HTML und ohne Anker passiert nichts', () => {
    expect(extractAndAnalyzeLinks(msg({body: '', bodyHtml: '<p>nur Text</p>'}))).toEqual([]);
  });
});

describe('detectQuickPhishingLevel', () => {
  it('normale Mail ist sicher', () => {
    expect(detectQuickPhishingLevel(msg())).toBe('safe');
  });

  it('verdächtige Absender-Endung allein ist Vorsicht', () => {
    expect(detectQuickPhishingLevel(msg({fromEmail: 'x@example.xyz'}))).toBe('caution');
  });

  it('Punycode-Absender ist Gefahr', () => {
    expect(detectQuickPhishingLevel(msg({fromEmail: 'x@xn--pypal-4ve.com'}))).toBe('danger');
  });

  it('Marke im Namen mit fremder Domain ist Gefahr', () => {
    const m = msg({fromName: 'PayPal Service', fromEmail: 'service@evil-example.com'});
    expect(detectQuickPhishingLevel(m)).toBe('danger');
  });

  it('Marke mit echter Domain ist sicher', () => {
    const m = msg({fromName: 'PayPal', fromEmail: 'service@mail.paypal.com'});
    expect(detectQuickPhishingLevel(m)).toBe('safe');
  });

  it('Dringlichkeitsphrase erhöht die Stufe', () => {
    const m = msg({subject: 'Ihr Konto wurde gesperrt', preview: ''});
    expect(detectQuickPhishingLevel(m)).toBe('caution');
  });

  it('riskanter Anhang allein ist Vorsicht', () => {
    const m = msg({attachments: [{id: '1', name: 'x.exe', sizeLabel: '1 KB', mimeType: 'x'}]});
    expect(detectQuickPhishingLevel(m)).toBe('caution');
  });

  it('funktioniert ohne Absender-Domain', () => {
    expect(detectQuickPhishingLevel(msg({fromEmail: ''}))).toBe('safe');
  });

  it('liefert für dasselbe Objekt (Cache) dasselbe Ergebnis', () => {
    const m = msg({fromEmail: 'x@example.xyz'});
    expect(detectQuickPhishingLevel(m)).toBe(detectQuickPhishingLevel(m));
  });
});

describe('detectPhishingSignals', () => {
  it('saubere Mail: safe, Score 0', () => {
    const r = detectPhishingSignals(msg());
    expect(r).toMatchObject({level: 'safe', score: 0, reasons: [], dangerousLinkCount: 0, hasHiddenForm: false});
  });

  it('kombiniert mehrere Signale zu Gefahr mit begrenztem Score', () => {
    const r = detectPhishingSignals(
      msg({
        fromName: 'Sparkasse',
        fromEmail: 'info@evil-example.xyz',
        subject: 'Letzte Warnung: Konto gesperrt',
        body: 'Bitte klicken Sie hier: https://203.0.113.5/login',
        bodyHtml: '<form action="x"><input type="password"></form>',
        attachments: [{id: '1', name: 'a.exe', sizeLabel: '1 KB', mimeType: 'x'}],
      })
    );
    expect(r.level).toBe('danger');
    expect(r.score).toBe(100);
    expect(r.hasHiddenForm).toBe(true);
    expect(r.dangerousLinkCount).toBeGreaterThan(0);
    expect(r.reasons.length).toBeGreaterThan(3);
    expect(new Set(r.reasons).size).toBe(r.reasons.length);
  });

  it('erkennt Formular im HTML', () => {
    const r = detectPhishingSignals(msg({bodyHtml: '<form><input name="u"></form>'}));
    expect(r.hasHiddenForm).toBe(true);
    expect(r.level).toBe('danger');
  });

  it('erkennt Passwortfeld ohne Formular-Tag', () => {
    expect(detectPhishingSignals(msg({bodyHtml: '<input type="password">'})).hasHiddenForm).toBe(true);
  });

  it('Vorsicht-Link allein ergibt Score 20 und Stufe safe', () => {
    const r = detectPhishingSignals(msg({body: 'Details: http://example.com/info'}));
    expect(r.cautionLinkCount).toBe(1);
    expect(r.score).toBe(20);
    expect(r.level).toBe('safe');
  });

  it('Vorsicht-Link plus riskanter Anhang ergibt Vorsicht', () => {
    const r = detectPhishingSignals(
      msg({
        body: 'http://example.com/info',
        attachments: [{id: '1', name: 'a.zip', sizeLabel: '1 KB', mimeType: 'x'}],
      })
    );
    expect(r.level).toBe('caution');
    expect(r.reasons).toContain('Anhang mit prüfungsbedürftigem Dateityp');
  });

  it('nennt die Marken-Abweichung im Grund', () => {
    const r = detectPhishingSignals(msg({subject: 'Ihr Amazon Paket', fromEmail: 'x@evil-example.com'}));
    expect(r.reasons.join(' ')).toContain('Amazon');
  });

  it('Cache liefert dasselbe Objekt', () => {
    const m = msg();
    expect(detectPhishingSignals(m)).toBe(detectPhishingSignals(m));
  });
});

describe('analyzeMessageLocally', () => {
  it('erkennt Aufgaben, Fristen und Antwortbedarf', () => {
    const r = analyzeMessageLocally(
      msg({
        fromName: 'Erika Muster',
        subject: 'Freigabe bis morgen',
        body: 'Hallo zusammen,\nkönntest du bitte den Bericht prüfen und freigeben? Das Treffen ist am 12.03.2026 um 14:00 Uhr.\nViele Grüße',
      })
    );
    expect(r.needsReply).toBe(true);
    expect(r.tasks.length).toBeGreaterThan(0);
    expect(r.deadlines).toEqual(expect.arrayContaining(['morgen', '12.03.2026']));
    expect(r.isNewsletter).toBe(false);
    expect(r.replySuggestions.length).toBe(3);
    expect(r.replySuggestions[0]).toContain('Hallo Erika');
  });

  it('Termin-Mails bekommen Termin-Antworten', () => {
    const r = analyzeMessageLocally(msg({subject: 'Termin', body: 'Passt dir Freitag um 10 Uhr für den Termin? Sag kurz Bescheid.'}));
    expect(r.replySuggestions.some((s) => s.includes('Kalender'))).toBe(true);
  });

  it('Newsletter braucht keine Antwort', () => {
    const r = analyzeMessageLocally(
      msg({subject: 'Rabatt', body: 'Jetzt 20% Rabatt sichern! Hier abmelden, wenn du keine Mails mehr willst.', hasUnsubscribeHeader: true})
    );
    expect(r.isNewsletter).toBe(true);
    expect(r.needsReply).toBe(false);
    expect(r.replySuggestions).toEqual(['Für Newsletter ist in der Regel keine Antwort erforderlich.']);
  });

  it('Newsletter-Erkennung über smartCategory', () => {
    expect(analyzeMessageLocally(msg({smartCategory: 'newsletter'})).isNewsletter).toBe(true);
  });

  it('einfache Info-Mail bekommt Danke-Antworten', () => {
    const r = analyzeMessageLocally(msg({body: 'Die Datei liegt jetzt im gemeinsamen Ordner ab.'}));
    expect(r.needsReply).toBe(false);
    expect(r.replySuggestions[0]).toContain('vielen Dank');
  });

  it('allgemeine Antwort bei Frage ohne Schlüsselwörter', () => {
    const r = analyzeMessageLocally(msg({body: 'Wie geht es dir denn so heute eigentlich?'}));
    expect(r.needsReply).toBe(true);
    expect(r.replySuggestions[0]).toContain('vielen Dank für deine Nachricht');
  });

  it.each(['Service Team', 'Stadtwerke Köln', 'Praxis Dr. X', 'Shop GmbH'])('neutrale Anrede für %s', (name) => {
    const r = analyzeMessageLocally(msg({fromName: name, body: 'Bitte prüfen Sie das kurz. Danke dafür.'}));
    expect(r.replySuggestions[0]).toMatch(/^Guten Tag, /);
  });

  it('leerer Absendername ergibt neutrale Anrede', () => {
    const r = analyzeMessageLocally(msg({fromName: '', body: 'Bitte prüfen Sie das kurz. Danke dafür.'}));
    expect(r.replySuggestions[0]).toMatch(/^Guten Tag, /);
  });

  it('kürzt lange Sätze in der Zusammenfassung', () => {
    const long = `Bitte ${'sehr '.repeat(60)}lang prüfen.`;
    const r = analyzeMessageLocally(msg({body: long}));
    expect(r.summary[0].length).toBeLessThanOrEqual(140);
    expect(r.summary[0].endsWith('…')).toBe(true);
  });

  it('nutzt die Vorschau, wenn keine Sätze gefunden werden', () => {
    const r = analyzeMessageLocally(msg({body: 'Ok', preview: 'Meine Vorschau'}));
    expect(r.summary).toEqual(['Meine Vorschau']);
  });

  it('begrenzt Fristen und Aufgaben', () => {
    const body = 'Bitte prüfen am Montag. Bitte prüfen am Dienstag. Bitte prüfen am Mittwoch. Bitte prüfen am Donnerstag. Bitte prüfen am Freitag.';
    const r = analyzeMessageLocally(msg({body}));
    expect(r.tasks.length).toBeLessThanOrEqual(3);
    expect(r.deadlines.length).toBeLessThanOrEqual(4);
  });

  it('überspringt Grußformeln in der Zusammenfassung', () => {
    const r = analyzeMessageLocally(msg({body: 'Mit freundlichen Grüßen\nBeste Grüße'}));
    expect(r.summary).toEqual(['Vorschau']);
  });

  it('übernimmt needsReply der Nachricht', () => {
    expect(analyzeMessageLocally(msg({needsReply: true})).needsReply).toBe(true);
  });
});

describe('getExternalImageWarning', () => {
  it.each([
    [{hasExternalImages: true}, true],
    [{bodyHtml: '<img src="https://t.example.com/p.gif">'}, true],
    [{bodyHtml: "<img alt='x' src='https://t.example.com/p.gif'>"}, true],
    [{bodyHtml: '<div style="background:url(https://x.example.com/a.png)">'}, true],
    [{body: '<img src=https://example.com/a.png>'}, true],
    [{bodyHtml: '<img src="data:image/png;base64,AAAA">'}, false],
    [{bodyHtml: '<p>kein Bild</p>'}, false],
    [{}, false],
  ] as const)('%j -> %s', (over, expected) => {
    expect(getExternalImageWarning(msg(over as Partial<MailMessage>))).toBe(expected);
  });
});
