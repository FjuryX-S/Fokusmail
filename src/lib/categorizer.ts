import {MailCategory, MailMessage, SortingRule, SortingSensitivity} from '../types/mail';

export interface ClassificationResult {
  category: MailCategory;
  score: number;
  reason: string;
  source: 'rule' | 'smart';
  matchedRuleId?: string;
}

const NEWSLETTER_SENDER_PATTERNS = [
  /noreply@/i,
  /no-reply@/i,
  /newsletter@/i,
  /news@/i,
  /marketing@/i,
  /promo@/i,
  /deals@/i,
  /offers@/i,
  /notifications?@/i,
  /updates?@/i,
  /digest@/i,
  /info@.*\.shop/i,
  /bounce/i,
];

const PROMO_CONTENT_PATTERNS: Array<{regex: RegExp; weight: number; label: string}> = [
  {regex: /\b(rabatt|gutschein|sale|angebot|sparen|prozent|%|\bdeals?\b|sonderaktion|flash sale)\b/i, weight: -28, label: 'Werbemuster erkannt'},
  {regex: /\b(abmelden|unsubscribe|newsletter|wochenrückblick|digest|neue kollektion|jetzt entdecken)\b/i, weight: -30, label: 'Newsletter-Struktur'},
  {regex: /\b(black friday|sommerschluss|versandkostenfrei|nur heute|letzte chance)\b/i, weight: -24, label: 'Aktionsmail'},
  {regex: /\b(folgen sie uns|social media|empfehlungen für dich|was du verpasst hast)\b/i, weight: -18, label: 'Automatische Benachrichtigung'},
];

const RELEVANT_CONTENT_PATTERNS: Array<{regex: RegExp; weight: number; label: string}> = [
  {regex: /\b(termin|meeting|einladung|rückruf|besprechung|uhr|datum|kalender|treffen)\b/i, weight: 26, label: 'Terminbezug'},
  {regex: /\b(rechnung|zahlung|überweisung|quittung|steuer|vertrag|mahnung|lohn|gehalt)\b/i, weight: 30, label: 'Finanz- oder Vertragsdokument'},
  {regex: /\b(dringend|wichtig|frist|bis morgen|bis freitag|rückmeldung|bestätigung|genehmigung)\b/i, weight: 28, label: 'Dringende Rückmeldung'},
  {regex: /\b(bestellung.*(versandt|bestätigt)|sendungsnummer|paket|lieferung heute|flugticket|buchungsbestätigung|bahn|arzt)\b/i, weight: 24, label: 'Wichtige Transaktion'},
  {regex: /\b(sicherheitscode|verifizierung|anmeldung|passwort|zwei-faktor|2fa|tan)\b/i, weight: 32, label: 'Sicherheitsrelevant'},
  {regex: /\b(hallo|hi|liebe[r]?|guten tag|kannst du|könnten sie|hast du kurz)\b/i, weight: 14, label: 'Direkte Ansprache'},
  {regex: /\?/, weight: 10, label: 'Enthält eine Frage'},
];

function extractDomain(email: string): string {
  const parts = email.toLowerCase().trim().split('@');
  return parts.length === 2 ? parts[1] : '';
}

function getThreshold(sensitivity: SortingSensitivity): number {
  if (sensitivity === 'strict') return 22;
  if (sensitivity === 'all_relevant') return -999;
  return 6; // balanced
}

/**
 * Lightweight, zero-latency deterministic classifier inspired by Outlook Focused Inbox.
 * Runs fully client-side (<0.2ms per email) to save battery and network traffic.
 */
export function classifyMessage(
  input: {
    fromEmail: string;
    fromName: string;
    subject: string;
    body: string;
    hasUnsubscribeHeader?: boolean;
    isReplyThread?: boolean;
    attachmentsCount?: number;
  },
  rules: SortingRule[],
  sensitivity: SortingSensitivity = 'balanced'
): ClassificationResult {
  const senderLower = input.fromEmail.toLowerCase().trim();
  const domain = extractDomain(senderLower);
  const haystack = `${input.subject}\n${input.body}`.toLowerCase();

  // 1. User-defined rules always win (exact sender > domain > keyword)
  const senderRule = rules.find(
    (r) => r.matchType === 'sender' && r.pattern.toLowerCase() === senderLower
  );
  if (senderRule) {
    return {
      category: senderRule.targetCategory,
      score: senderRule.targetCategory === 'relevant' ? 100 : -100,
      reason: `Eigene Regel (${senderRule.pattern})`,
      source: 'rule',
      matchedRuleId: senderRule.id,
    };
  }

  const domainRule = rules.find(
    (r) => r.matchType === 'domain' && domain === r.pattern.toLowerCase().replace(/^@/, '')
  );
  if (domainRule) {
    return {
      category: domainRule.targetCategory,
      score: domainRule.targetCategory === 'relevant' ? 95 : -95,
      reason: `Domain-Regel (@${domainRule.pattern.replace(/^@/, '')})`,
      source: 'rule',
      matchedRuleId: domainRule.id,
    };
  }

  const keywordRule = rules.find(
    (r) => r.matchType === 'keyword' && r.pattern.trim() && haystack.includes(r.pattern.toLowerCase())
  );
  if (keywordRule) {
    return {
      category: keywordRule.targetCategory,
      score: keywordRule.targetCategory === 'relevant' ? 90 : -90,
      reason: `Schlüsselwort-Regel („${keywordRule.pattern}“)`,
      source: 'rule',
      matchedRuleId: keywordRule.id,
    };
  }

  if (sensitivity === 'all_relevant') {
    return {
      category: 'relevant',
      score: 100,
      reason: 'Alle Mails auf Relevant eingestellt',
      source: 'smart',
    };
  }

  // 2. Smart heuristic scoring
  let score = 10;
  let topPositive: {weight: number; label: string} | null = null;
  let topNegative: {weight: number; label: string} | null = null;

  if (input.hasUnsubscribeHeader) {
    score -= 36;
    topNegative = {weight: 36, label: 'Abmelde-Header (Newsletter)'};
  }

  if (input.isReplyThread) {
    score += 34;
    topPositive = {weight: 34, label: 'Laufende Unterhaltung'};
  }

  if ((input.attachmentsCount ?? 0) > 0) {
    score += 14;
    if (!topPositive || 14 > topPositive.weight) {
      topPositive = {weight: 14, label: 'Enthält Dateianhang'};
    }
  }

  const isBulkSender = NEWSLETTER_SENDER_PATTERNS.some((rx) => rx.test(senderLower));
  if (isBulkSender) {
    score -= 22;
    if (!topNegative || 22 > topNegative.weight) {
      topNegative = {weight: 22, label: 'Automatischer Absender'};
    }
  } else if (input.fromName.includes(' ') && !/team|shop|service|news|info/i.test(input.fromName)) {
    score += 18;
    if (!topPositive || 18 > topPositive.weight) {
      topPositive = {weight: 18, label: 'Persönlicher Kontakt'};
    }
  }

  for (const p of RELEVANT_CONTENT_PATTERNS) {
    if (p.regex.test(haystack)) {
      score += p.weight;
      if (!topPositive || p.weight > topPositive.weight) {
        topPositive = {weight: p.weight, label: p.label};
      }
    }
  }

  for (const n of PROMO_CONTENT_PATTERNS) {
    if (n.regex.test(haystack)) {
      score += n.weight;
      const absW = Math.abs(n.weight);
      if (!topNegative || absW > topNegative.weight) {
        topNegative = {weight: absW, label: n.label};
      }
    }
  }

  const threshold = getThreshold(sensitivity);
  const category: MailCategory = score >= threshold ? 'relevant' : 'other';

  const reason =
    category === 'relevant'
      ? topPositive?.label || 'Direkte Zustellung'
      : topNegative?.label || 'Geringere Priorität';

  return {
    category,
    score: Math.max(-100, Math.min(100, Math.round(score))),
    reason,
    source: 'smart',
  };
}

export function applyRulesToMessages(
  messages: MailMessage[],
  rules: SortingRule[],
  sensitivity: SortingSensitivity
): MailMessage[] {
  return messages.map((msg) => {
    if (msg.folder === 'sent' || msg.folder === 'drafts') return msg;
    const res = classifyMessage(
      {
        fromEmail: msg.fromEmail,
        fromName: msg.fromName,
        subject: msg.subject,
        body: msg.body,
        hasUnsubscribeHeader: msg.hasUnsubscribeHeader,
        isReplyThread: msg.isReplyThread,
        attachmentsCount: msg.attachments.length,
      },
      rules,
      sensitivity
    );
    // Respect explicit single-message manual overrides unless a new matching rule explicitly applies
    if (msg.categorySource === 'manual' && res.source !== 'rule') {
      return msg;
    }
    return {
      ...msg,
      category: res.category,
      categoryScore: res.score,
      categoryReason: res.reason,
      categorySource: res.source,
    };
  });
}

export function getSenderDomain(email: string): string {
  return extractDomain(email);
}
