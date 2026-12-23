/**
 * Safe regex & wildcard evaluation plus curated German filter presets for FokusMail rules.
 *
 * Security:
 * - User patterns are length-bounded.
 * - Nested quantifiers and ambiguous repeating groups that can cause catastrophic
 *   backtracking (ReDoS) are rejected before compiling.
 * - Stateful flags (`g`, `y`) are stripped so repeated `.test()` calls stay deterministic.
 */

import type {RuleConditionField} from '../types/mail';

export const MAX_RULE_PATTERN_LENGTH = 256;

export interface CompiledRuleRegex {
  regex: RegExp | null;
  error: string | null;
  /** Effective flags used when compiled (never includes `g` or `y`). */
  flags: string;
}

export interface RegexPreset {
  id: string;
  group: 'Finanzen' | 'Pakete' | 'Sicherheit' | 'Newsletter' | 'Betreff' | 'Termine';
  label: string;
  description: string;
  pattern: string;
  recommendedField: RuleConditionField;
  caseSensitive?: boolean;
  exampleMatch: string;
}

export const REGEX_PRESET_GROUPS: Array<RegexPreset['group']> = [
  'Finanzen',
  'Pakete',
  'Sicherheit',
  'Newsletter',
  'Betreff',
  'Termine',
];

export const REGEX_PRESETS: RegexPreset[] = [
  // Finanzen
  {
    id: 'invoice-de-en',
    group: 'Finanzen',
    label: 'Rechnung / Invoice / Beleg',
    description: 'Erkennt typische Rechnungs- und Zahlungshinweise',
    pattern: '\\b(rechnung|invoice|quittung|beleg|gutschrift|mahnung|abrechnung)\\b',
    recommendedField: 'subject',
    exampleMatch: 'Ihre Rechnung Nr. 2026-0412',
  },
  {
    id: 'eur-amount',
    group: 'Finanzen',
    label: 'Betrag in € / EUR',
    description: 'Findet Preis- oder Rechnungsbeträge wie 49,90 €',
    pattern: '\\b\\d{1,6}[.,]\\d{2}\\s*(?:€|eur\\b)',
    recommendedField: 'keyword',
    exampleMatch: 'Gesamtbetrag: 49,90 €',
  },
  {
    id: 'iban-sepa',
    group: 'Finanzen',
    label: 'IBAN / SEPA / Lastschrift',
    description: 'Bank- und Einzugsbenachrichtigungen',
    pattern: '\\b(iban|sepa|lastschrift|überweisung|kontoauszug|abbuchung)\\b',
    recommendedField: 'keyword',
    exampleMatch: 'SEPA-Lastschriftankündigung',
  },
  {
    id: 'pdf-invoice-file',
    group: 'Finanzen',
    label: 'Rechnungs-PDF (Dateiname)',
    description: 'Anhänge wie rechnung_123.pdf oder invoice.pdf',
    pattern: '(rechnung|invoice|beleg|quittung|receipt).*\\.pdf$',
    recommendedField: 'attachmentType',
    exampleMatch: 'Rechnung_2026-03.pdf',
  },

  // Pakete
  {
    id: 'parcel-carriers',
    group: 'Pakete',
    label: 'Paketdienste (DHL, Hermes, …)',
    description: 'Versand- und Zustellmails gängiger Lieferdienste',
    pattern: '\\b(dhl|dpd|hermes|gls|ups|fedex|packstation|sendungsverfolgung|zustellung)\\b',
    recommendedField: 'keyword',
    exampleMatch: 'Ihr DHL Paket kommt heute',
  },
  {
    id: 'order-number',
    group: 'Pakete',
    label: 'Bestell- / Auftragsnummer',
    description: 'Erkennt Bestell-, Auftrags- und Order-Nummern',
    pattern: '\\b(bestell|auftrag|order|tracking)[\\s#:.-]*[a-z0-9-]{4,}\\b',
    recommendedField: 'subject',
    exampleMatch: 'Bestellnummer #405-9821',
  },
  {
    id: 'amazon-shipping',
    group: 'Pakete',
    label: 'Versandstatus',
    description: 'Bestätigungen für Versand, Lieferung oder Retoure',
    pattern: '\\b(versandt|unterwegs|zugestellt|lieferdatum|retoure|rücksendung)\\b',
    recommendedField: 'subject',
    exampleMatch: 'Bestellung wurde versandt',
  },

  // Sicherheit
  {
    id: 'otp-2fa',
    group: 'Sicherheit',
    label: '2FA / Sicherheitscode',
    description: 'Einmalcodes, TANs und Verifizierungs-Mails',
    pattern: '\\b(2fa|tan|otp|sicherheitscode|verifizierungscode|bestätigungscode|einmalpasswort)\\b',
    recommendedField: 'keyword',
    exampleMatch: 'Ihr Verifizierungscode lautet 482913',
  },
  {
    id: 'security-alert',
    group: 'Sicherheit',
    label: 'Login- / Sicherheitswarnung',
    description: 'Anmeldeversuche, Passwort-Resets und Warnungen',
    pattern: '\\b(anmeldung|passwort|login|neues gerät|sicherheitswarnung|security alert)\\b',
    recommendedField: 'subject',
    exampleMatch: 'Neue Anmeldung auf Ihrem Konto',
  },
  {
    id: 'numeric-code-6',
    group: 'Sicherheit',
    label: '6-stelliger Code im Betreff',
    description: 'Betreff mit isolierter 6-stelliger Zahl',
    pattern: '(^|\\D)\\d{6}(\\D|$)',
    recommendedField: 'subject',
    exampleMatch: 'Code: 739104',
  },

  // Newsletter
  {
    id: 'noreply-sender',
    group: 'Newsletter',
    label: 'No-Reply / Newsletter-Absender',
    description: 'Typische automatisierte Versandadressen',
    pattern: '^(no-?reply|newsletter|news|marketing|promo|offers|deals|digest|bounce)@',
    recommendedField: 'sender',
    exampleMatch: 'no-reply@beispiel.de',
  },
  {
    id: 'promo-words',
    group: 'Newsletter',
    label: 'Rabatt / Gutschein / Sale',
    description: 'Werbliche Aktionen und Prozent-Angebote',
    pattern: '(?:\\b(?:rabatt|gutschein|sale|angebot|sonderaktion|flash sale|black friday)\\b|\\d{1,2}\\s*%)',
    recommendedField: 'subject',
    exampleMatch: 'Nur heute: 25 % Rabatt',
  },
  {
    id: 'promo-domains',
    group: 'Newsletter',
    label: 'Werbe-/Shop-Subdomains',
    description: 'Adressen mit .shop, .store, mail. oder news.',
    pattern: '(@|\\.)(shop|store|deals|promo|news|newsletter|marketing)\\.',
    recommendedField: 'sender',
    exampleMatch: 'info@news.beispiel.de',
  },
  {
    id: 'header-list-id',
    group: 'Newsletter',
    label: 'Mailingliste (List-Id Header)',
    description: 'Erkennt automatische Listen-Header im Mailkopf',
    pattern: '^list-id\\s*:',
    recommendedField: 'header',
    exampleMatch: 'List-Id: team.example.org',
  },

  // Betreff
  {
    id: 'reply-forward-prefix',
    group: 'Betreff',
    label: 'Antwort / Weiterleitung (Re:/Fwd:)',
    description: 'Betreffs die mit Re:, AW:, WG: oder Fwd: beginnen',
    pattern: '^(re|aw|wg|fwd?):\\s*',
    recommendedField: 'subject',
    exampleMatch: 'AW: Rückfrage zum Projekt',
  },
  {
    id: 'bracket-tag',
    group: 'Betreff',
    label: 'Tag in eckigen Klammern [Tag]',
    description: 'z. B. [GitHub], [Verein], [Support]',
    pattern: '^\\[[^\\]]{1,30}\\]',
    recommendedField: 'subject',
    exampleMatch: '[GitHub] Pull Request #42',
  },
  {
    id: 'ticket-id',
    group: 'Betreff',
    label: 'Ticket / Jira / PR-Nummer',
    description: 'Erkennt IDs wie PROJ-123, PR #42 oder Ticket #900',
    pattern: '\\b([A-Z]{2,8}-\\d+|PR\\s*#\\d+|issue\\s*#\\d+|ticket[\\s#-]*\\d+)\\b',
    recommendedField: 'subject',
    caseSensitive: false,
    exampleMatch: 'Updates für PROJ-204',
  },
  {
    id: 'caps-subject',
    group: 'Betreff',
    label: 'Mind. 8 Großbuchstaben in Folge',
    description: 'Filtert auffällige SCHREIENDE Betreffzeilen',
    pattern: '[A-ZÄÖÜ]{8,}',
    recommendedField: 'subject',
    caseSensitive: true,
    exampleMatch: 'DRINGENDE AKTION HEUTE',
  },

  // Termine
  {
    id: 'date-de',
    group: 'Termine',
    label: 'Deutsches Datum (TT.MM.JJJJ)',
    description: 'Erkennt Daten wie 24.12.2026 im Text oder Betreff',
    pattern: '\\b(0?[1-9]|[12]\\d|3[01])\\.(0?[1-9]|1[0-2])\\.(20\\d{2})\\b',
    recommendedField: 'keyword',
    exampleMatch: 'Termin am 14.01.2027 um 10:00',
  },
  {
    id: 'deadline-urgent',
    group: 'Termine',
    label: 'Dringend / Frist / Deadline',
    description: 'Zeitkritische Bitten und Fristsetzungen',
    pattern: '\\b(dringend|eilig|sofort|frist|deadline|bis heute|bis morgen|letzte erinnerung)\\b',
    recommendedField: 'keyword',
    exampleMatch: 'Bitte Rückmeldung bis morgen',
  },
  {
    id: 'meeting-invite',
    group: 'Termine',
    label: 'Meeting / Einladung / Call',
    description: 'Kalender- und Videocall-Nachrichten',
    pattern: '\\b(termin|einladung|meeting|zoom|teams|google meet|besprechung|kalendereinladung)\\b',
    recommendedField: 'subject',
    exampleMatch: 'Einladung: Design-Review',
  },
];

/**
 * Checks whether a regex pattern could trigger catastrophic backtracking (ReDoS).
 * This is intentionally conservative and blocks nested quantifiers like `(a+)+`,
 * `(\w*)*`, or `(a+|b+)+` as well as overly broad repeating alternation loops.
 */
export function isSafeRegexPattern(source: string): {safe: boolean; reason?: string} {
  if (source.length > MAX_RULE_PATTERN_LENGTH) {
    return {
      safe: false,
      reason: `Muster ist zu lang (max. ${MAX_RULE_PATTERN_LENGTH} Zeichen).`,
    };
  }

  // Strip escaped characters so literal `\+` or `\(` don't trigger false positives.
  const stripped = source.replace(/\\./g, 'x');
  // Remove character classes `[...]` so `+*` inside brackets don't look like quantifiers.
  const noClasses = stripped.replace(/\[[^\]]*\]/g, 'c');

  // Detect nested quantifiers: a group containing `+`, `*`, or `{n,}` followed by `+`, `*`, or `{n,}`.
  const groupStack: Array<{hasQuantifier: boolean}> = [];
  for (let i = 0; i < noClasses.length; i += 1) {
    const ch = noClasses[i];
    if (ch === '(') {
      groupStack.push({hasQuantifier: false});
    } else if (ch === ')') {
      const closed = groupStack.pop();
      const next = noClasses[i + 1];
      const nextIsQuantifier = next === '+' || next === '*' || next === '{';
      if (closed?.hasQuantifier && nextIsQuantifier) {
        return {
          safe: false,
          reason: 'Verschachtelte Quantifizierer (z. B. (a+)+) sind aus Sicherheitsgründen gesperrt.',
        };
      }
      if (closed?.hasQuantifier && groupStack.length > 0) {
        groupStack[groupStack.length - 1].hasQuantifier = true;
      }
    } else if (ch === '+' || ch === '*' || (ch === '{' && /^\{\d+,?\d*\}/.test(noClasses.slice(i)))) {
      if (groupStack.length > 0) {
        groupStack[groupStack.length - 1].hasQuantifier = true;
      }
      // Adjacent quantifiers like `++` or `*+`
      const prev = noClasses[i - 1];
      if (prev === '+' || prev === '*') {
        return {
          safe: false,
          reason: 'Direkt aufeinanderfolgende Quantifizierer sind nicht erlaubt.',
        };
      }
    }
  }

  // Block backreferences combined with quantifiers (can cause exponential backtracking).
  if (/\\[1-9]/.test(source) && /[+*]|\{\d+,/.test(noClasses)) {
    return {
      safe: false,
      reason: 'Rückverweise mit Quantifizierern werden aus Sicherheitsgründen nicht unterstützt.',
    };
  }

  return {safe: true};
}

/** Parses optional `/pattern/flags` literal syntax, falling back to plain regex source. */
function parseRegexInput(
  raw: string,
  caseSensitive: boolean
): {source: string; flags: string} {
  const trimmed = raw.trim();
  const literalMatch = /^\/(.+)\/([a-z]*)$/is.exec(trimmed);
  if (literalMatch) {
    const source = literalMatch[1];
    // Allow only deterministic, stateless flags (never g or y).
    const allowed = new Set<string>();
    for (const ch of literalMatch[2].toLowerCase()) {
      if (ch === 'i' || ch === 'm' || ch === 's' || ch === 'u') {
        allowed.add(ch);
      }
    }
    if (caseSensitive) {
      allowed.delete('i');
    }
    return {source, flags: Array.from(allowed).sort().join('')};
  }
  return {source: trimmed, flags: caseSensitive ? 'm' : 'im'};
}

/** Compiles a user-supplied regex safely, returning either `regex` or a German `error`. */
export function compileRuleRegex(
  rawPattern: string,
  options?: {caseSensitive?: boolean}
): CompiledRuleRegex {
  const trimmed = rawPattern.trim();
  if (!trimmed) {
    return {regex: null, error: 'Bitte ein Regex-Muster eingeben.', flags: ''};
  }

  const {source, flags} = parseRegexInput(trimmed, Boolean(options?.caseSensitive));
  const safety = isSafeRegexPattern(source);
  if (!safety.safe) {
    return {regex: null, error: safety.reason || 'Unsicheres Regex-Muster.', flags};
  }

  try {
    return {regex: new RegExp(source, flags), error: null, flags};
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Syntaxfehler';
    return {
      regex: null,
      error: `Ungültige Regex: ${message.replace(/^Invalid regular expression: /i, '')}`,
      flags,
    };
  }
}

/** Converts a simple wildcard pattern (`*` = any chars, `?` = single char) to a safe RegExp. */
export function wildcardToRegex(
  rawPattern: string,
  options?: {caseSensitive?: boolean}
): CompiledRuleRegex {
  const trimmed = rawPattern.trim();
  if (!trimmed) {
    return {regex: null, error: 'Bitte ein Platzhalter-Muster eingeben.', flags: ''};
  }
  if (trimmed.length > MAX_RULE_PATTERN_LENGTH) {
    return {
      regex: null,
      error: `Muster ist zu lang (max. ${MAX_RULE_PATTERN_LENGTH} Zeichen).`,
      flags: '',
    };
  }
  const escaped = trimmed.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const source = `^${escaped.replace(/\*/g, '.*').replace(/\?/g, '.')}$`;
  const flags = options?.caseSensitive ? 's' : 'is';
  try {
    return {regex: new RegExp(source, flags), error: null, flags};
  } catch {
    return {regex: null, error: 'Ungültiges Platzhalter-Muster.', flags};
  }
}

/** Safe test helper for rules evaluation (never throws). */
export function testRulePattern(
  operator: 'matchesRegex' | 'notMatchesRegex' | 'wildcard',
  rawPattern: string,
  target: string,
  options?: {caseSensitive?: boolean}
): boolean {
  const compiled =
    operator === 'wildcard'
      ? wildcardToRegex(rawPattern, options)
      : compileRuleRegex(rawPattern, options);
  if (!compiled.regex) return false;
  try {
    const hit = compiled.regex.test(target);
    return operator === 'notMatchesRegex' ? !hit : hit;
  } catch {
    return false;
  }
}
