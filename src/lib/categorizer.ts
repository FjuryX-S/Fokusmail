/**
 * Intelligente Klassifizierungs-Engine für FokusMail.
 *
 * Bewertet Nachrichten in fester Priorität: explizite Benutzerregeln → gelernte Absenderprofile
 * → Heuristiken (Header, Absender, Betreff, Text) und ordnet sie einer `SmartCategory` sowie
 * dem Haupttab (*Relevant* oder *Sonstiges*) zu.
 */
import {
  MailCategory,
  MailFolder,
  MailMessage,
  RuleActions,
  RuleCondition,
  SenderProfile,
  SmartCategory,
  SortingRule,
  SortingSensitivity,
  MailAccount,
} from '../types/mail';
import {serverFolderFor} from './serverFolders';
import {testRulePattern} from './ruleRegex';

export interface ClassificationResult {
  category: MailCategory;
  smartCategory: SmartCategory;
  score: number;
  importance: number;
  urgency: number;
  needsReply: boolean;
  reason: string;
  factors: string[];
  source: 'rule' | 'smart';
  matchedRuleId?: string;
  appliedActions?: RuleActions;
}

export const SMART_CATEGORY_LABELS: Record<SmartCategory, string> = {
  relevant: 'Relevant',
  priority: 'Priorität',
  other: 'Sonstiges',
  newsletter: 'Newsletter',
  notifications: 'Benachrichtigungen',
  orders: 'Bestellungen & Rechnungen',
  events: 'Termine & Einladungen',
};

const NEWSLETTER_SENDER_PATTERNS = [
  /noreply@/i,
  /no-reply@/i,
  /newsletter@/i,
  /news@/i,
  /marketing@/i,
  /promo@/i,
  /deals@/i,
  /offers@/i,
  /digest@/i,
  /info@.*\.shop/i,
  /bounce/i,
];

const NOTIFICATION_SENDER_PATTERNS = [
  /notifications?@/i,
  /updates?@/i,
  /alerts?@/i,
  /tracking@/i,
  /system@/i,
  /security@/i,
  /service@/i,
];

const PROMO_CONTENT_PATTERNS: Array<{regex: RegExp; weight: number; label: string}> = [
  {regex: /\b(rabatt|gutschein|sale|angebot|sparen|prozent|%|\bdeals?\b|sonderaktion|flash sale)\b/i, weight: -28, label: 'Werbemuster erkannt'},
  {regex: /\b(abmelden|unsubscribe|newsletter|wochenrückblick|digest|neue kollektion|jetzt entdecken)\b/i, weight: -30, label: 'Newsletter-Struktur'},
  {regex: /\b(black friday|sommerschluss|versandkostenfrei|nur heute|letzte chance)\b/i, weight: -24, label: 'Aktionsmail'},
  {regex: /\b(folgen sie uns|social media|empfehlungen für dich|was du verpasst hast)\b/i, weight: -18, label: 'Automatische Empfehlung'},
];

const ORDER_PATTERNS = /\b(rechnung|jahresrechnung|zahlung|überweisung|quittung|steuer|bestellbestätigung|bestellung.*(versandt|bestätigt)|sendungsnummer|paket|lieferung|abschlag|guthaben)\b/i;
const EVENT_PATTERNS = /\b(termin|terminerinnerung|terminverschiebung|meeting|einladung|besprechung|design-review|kalender|hütte bestätigt|vorsorge)\b/i;
const URGENT_PATTERNS = /\b(dringend|eilig|sofort|frist|bis heute|bis morgen|bis freitag|bis \d{1,2}\s*uhr|letzte erinnerung|mahnung)\b/i;
const SECURITY_PATTERNS = /\b(sicherheitscode|verifizierung|anmeldung|passwort|zwei-faktor|2fa|tan)\b/i;
const QUESTION_OR_ACTION = /\?|\b(kannst du|könnten sie|hast du kurz|gib kurz bescheid|kurz prüfen|rückmeldung|freigeben|bitte bestätigen)\b/i;
const GREETING_PATTERNS = /\b(hallo|hi|liebe[r]?|guten tag)\b/i;

function extractDomain(email: string): string {
  const parts = email.toLowerCase().trim().split('@');
  return parts.length === 2 ? parts[1] : '';
}

function getThreshold(sensitivity: SortingSensitivity): number {
  if (sensitivity === 'strict') return 22;
  if (sensitivity === 'all_relevant') return -999;
  return 6;
}

export function smartToPrimaryCategory(smart: SmartCategory): MailCategory {
  if (smart === 'newsletter' || smart === 'other' || smart === 'notifications') {
    return 'other';
  }
  return 'relevant';
}

function evaluateCondition(
  cond: RuleCondition,
  input: {
    fromEmail: string;
    fromName?: string;
    toEmail?: string;
    subject: string;
    body: string;
    rawHeaders?: string;
    hasUnsubscribeHeader?: boolean;
    listUnsubscribeUrl?: string;
    listUnsubscribeMailto?: string;
    attachments?: Array<{name: string; mimeType: string}>;
  },
  isVip: boolean
): boolean {
  const caseSensitive = Boolean(cond.caseSensitive);
  const rawVal = cond.value.trim();
  const val = caseSensitive ? rawVal : rawVal.toLowerCase();
  const sender = input.fromEmail.trim();
  const senderName = (input.fromName || '').trim();
  const domain = extractDomain(sender);
  const recipient = (input.toEmail || '').trim();
  const subject = input.subject;
  const body = input.body;
  const haystack = `${subject}\n${body}`;
  const rawHeaders = input.rawHeaders || '';

  const matchString = (rawTarget: string): boolean => {
    if (!rawVal) return false;
    if (cond.operator === 'matchesRegex' || cond.operator === 'notMatchesRegex' || cond.operator === 'wildcard') {
      return testRulePattern(cond.operator, rawVal, rawTarget, {caseSensitive});
    }
    const target = caseSensitive ? rawTarget : rawTarget.toLowerCase();
    switch (cond.operator) {
      case 'equals':
        return target === val;
      case 'notEquals':
        return target !== val;
      case 'startsWith':
        return target.startsWith(val);
      case 'endsWith':
        return target.endsWith(val);
      case 'notContains':
        return !target.includes(val);
      case 'contains':
      default:
        return target.includes(val);
    }
  };

  const applyBool = (flag: boolean): boolean => (cond.operator === 'isFalse' ? !flag : flag);

  switch (cond.field) {
    case 'sender':
      return matchString(sender);
    case 'senderName':
      return matchString(senderName);
    case 'recipient':
      return matchString(recipient);
    case 'domain': {
      if (cond.operator === 'equals' || cond.operator === 'notEquals') {
        const cleanedVal = val.replace(/^@/, '');
        const eq = (caseSensitive ? domain : domain.toLowerCase()) === cleanedVal;
        return cond.operator === 'notEquals' ? !eq : eq;
      }
      return matchString(domain);
    }
    case 'subject':
      return matchString(subject);
    case 'body':
      return matchString(body);
    case 'keyword':
      return matchString(haystack);
    case 'header':
      return matchString(rawHeaders);
    case 'hasAttachment':
      return applyBool((input.attachments?.length ?? 0) > 0);
    case 'attachmentType': {
      const list = input.attachments || [];
      if (cond.operator === 'notContains' || cond.operator === 'notEquals' || cond.operator === 'notMatchesRegex') {
        if (list.length === 0) return false;
        return list.every((a) => matchString(a.name) && matchString(a.mimeType));
      }
      return list.some((a) => matchString(a.name) || matchString(a.mimeType));
    }
    case 'isNewsletter':
      return applyBool(
        Boolean(
          input.hasUnsubscribeHeader ||
            NEWSLETTER_SENDER_PATTERNS.some((rx) => rx.test(sender.toLowerCase()))
        )
      );
    case 'listUnsubscribe':
      return applyBool(
        Boolean(input.hasUnsubscribeHeader || input.listUnsubscribeUrl || input.listUnsubscribeMailto)
      );
    case 'isVip':
      return applyBool(isVip);
    default:
      return false;
  }
}

function matchesRule(
  rule: SortingRule,
  input: {
    fromEmail: string;
    fromName?: string;
    toEmail?: string;
    subject: string;
    body: string;
    rawHeaders?: string;
    hasUnsubscribeHeader?: boolean;
    listUnsubscribeUrl?: string;
    listUnsubscribeMailto?: string;
    attachments?: Array<{name: string; mimeType: string}>;
  },
  isVip: boolean
): boolean {
  if (rule.enabled === false) return false;

  if (rule.conditions && rule.conditions.length > 0) {
    const mode = rule.matchMode || 'all';
    return mode === 'all'
      ? rule.conditions.every((c) => evaluateCondition(c, input, isVip))
      : rule.conditions.some((c) => evaluateCondition(c, input, isVip));
  }

  // Legacy rule format compatibility
  const senderLower = input.fromEmail.toLowerCase().trim();
  const domain = extractDomain(senderLower);
  const haystack = `${input.subject}\n${input.body}`.toLowerCase();
  const pat = rule.pattern.toLowerCase().trim();
  if (!pat) return false;

  if (rule.matchType === 'sender') return senderLower === pat;
  if (rule.matchType === 'domain') return domain === pat.replace(/^@/, '');
  return haystack.includes(pat);
}

/**
 * Lightweight, zero-latency deterministic classifier inspired by Outlook Focused Inbox & Spark Smart Inbox.
 * Runs fully client-side with 3-axis scoring (importance, urgency, needsReply).
 */
export function classifyMessage(
  input: {
    fromEmail: string;
    fromName: string;
    toEmail?: string;
    subject: string;
    body: string;
    rawHeaders?: string;
    hasUnsubscribeHeader?: boolean;
    listUnsubscribeUrl?: string;
    listUnsubscribeMailto?: string;
    isReplyThread?: boolean;
    attachmentsCount?: number;
    attachments?: Array<{name: string; mimeType: string}>;
  },
  rules: SortingRule[],
  sensitivity: SortingSensitivity = 'balanced',
  senderProfiles: SenderProfile[] = [],
  indexedSenders?: ReadonlyMap<string, SenderProfile>
): ClassificationResult {
  const senderLower = input.fromEmail.toLowerCase().trim();
  const haystack = `${input.subject}\n${input.body}`;
  const attachments = input.attachments || [];
  const attachmentsCount = input.attachmentsCount ?? attachments.length;

  const senderProfile = indexedSenders ? indexedSenders.get(senderLower) : senderProfiles.find((p) => p.email.toLowerCase() === senderLower);
  const isVip = Boolean(senderProfile?.isVip || senderProfile?.disposition === 'vip');

  // 1. User-defined explicit rules ALWAYS take top priority (single-pass, loop-safe)
  for (const rule of rules) {
    if (matchesRule(rule, {...input, attachments}, isVip)) {
      const smart: SmartCategory =
        rule.actions?.smartCategory || (rule.targetCategory === 'relevant' ? 'relevant' : 'other');
      const primary = smartToPrimaryCategory(smart);
      const label = rule.name || rule.pattern || 'Eigene Regel';
      return {
        category: primary,
        smartCategory: smart,
        score: primary === 'relevant' ? 95 : -95,
        importance: smart === 'priority' ? 98 : primary === 'relevant' ? 85 : 20,
        urgency: URGENT_PATTERNS.test(haystack) ? 80 : 30,
        needsReply: primary === 'relevant' && QUESTION_OR_ACTION.test(haystack),
        reason: `Regel: ${label}`,
        factors: [`Aktive Benutzerregel „${label}“`],
        source: 'rule',
        matchedRuleId: rule.id,
        appliedActions: rule.actions,
      };
    }
  }

  // 2. Explicit sender disposition (from self-learning / context menu)
  if (senderProfile && senderProfile.disposition !== 'default') {
    const disp = senderProfile.disposition;
    if (disp === 'blocked') {
      return {
        category: 'other',
        smartCategory: 'other',
        score: -100,
        importance: 0,
        urgency: 0,
        needsReply: false,
        reason: 'Blockierter Absender',
        factors: ['Manuell als blockiert / Spam markiert'],
        source: 'rule',
        appliedActions: {targetFolder: 'spam', markRead: true},
      };
    }
    if (disp === 'vip') {
      return {
        category: 'relevant',
        smartCategory: 'priority',
        score: 100,
        importance: 98,
        urgency: URGENT_PATTERNS.test(haystack) ? 92 : 55,
        needsReply: QUESTION_OR_ACTION.test(haystack),
        reason: 'VIP-Absender',
        factors: ['Als VIP-Kontakt festgelegt'],
        source: 'rule',
      };
    }
    if (disp === 'archive') {
      return {
        category: 'other',
        smartCategory: 'other',
        score: -75,
        importance: 25,
        urgency: 10,
        needsReply: false,
        reason: 'Automatisch archivieren',
        factors: ['Absenderregel: direkt ins Archiv'],
        source: 'rule',
        appliedActions: {archive: true},
      };
    }
    const smart: SmartCategory =
      disp === 'newsletter'
        ? 'newsletter'
        : disp === 'notifications'
          ? 'notifications'
          : disp === 'relevant'
            ? 'relevant'
            : 'other';
    const primary = smartToPrimaryCategory(smart);
    return {
      category: primary,
      smartCategory: smart,
      score: primary === 'relevant' ? 90 : -90,
      importance: primary === 'relevant' ? 82 : 18,
      urgency: URGENT_PATTERNS.test(haystack) ? 70 : 15,
      needsReply: primary === 'relevant' && QUESTION_OR_ACTION.test(haystack),
      reason: `Absenderregel (${SMART_CATEGORY_LABELS[smart]})`,
      factors: [`Dauerhaft als „${SMART_CATEGORY_LABELS[smart]}“ festgelegt`],
      source: 'rule',
    };
  }

  if (sensitivity === 'all_relevant') {
    return {
      category: 'relevant',
      smartCategory: 'relevant',
      score: 100,
      importance: 75,
      urgency: URGENT_PATTERNS.test(haystack) ? 80 : 30,
      needsReply: QUESTION_OR_ACTION.test(haystack),
      reason: 'Alle Mails auf Relevant',
      factors: ['Filter-Empfindlichkeit steht auf Minimal'],
      source: 'smart',
    };
  }

  // 3. Multi-factor smart relevance & 3-axis scoring
  let score = 10;
  let importance = 45;
  let urgency = 20;
  const factors: string[] = [];

  const isBulkSender = NEWSLETTER_SENDER_PATTERNS.some((rx) => rx.test(senderLower));
  const isNotifSender = NOTIFICATION_SENDER_PATTERNS.some((rx) => rx.test(senderLower));
  const isOrder = ORDER_PATTERNS.test(haystack);
  const isEvent = EVENT_PATTERNS.test(haystack);
  const isUrgent = URGENT_PATTERNS.test(haystack);
  const isSecurity = SECURITY_PATTERNS.test(haystack);
  const hasGreeting = GREETING_PATTERNS.test(haystack);
  const hasQuestionOrAction = QUESTION_OR_ACTION.test(haystack);
  const looksPersonalName =
    input.fromName.includes(' ') && !/team|shop|service|news|info|roasters|deals|magazin/i.test(input.fromName);

  if (input.hasUnsubscribeHeader) {
    score -= 36;
    importance -= 25;
    factors.push('Abmelde-Header (Newsletter)');
  }
  if (input.isReplyThread) {
    score += 34;
    importance += 25;
    urgency += 15;
    factors.push('Laufende Unterhaltung');
  }
  if (attachmentsCount > 0) {
    score += 14;
    importance += 12;
    factors.push(`${attachmentsCount} Dateianhang`);
  }
  if (isBulkSender) {
    score -= 22;
    importance -= 18;
    factors.push('Automatischer Massenversand');
  } else if (looksPersonalName) {
    score += 18;
    importance += 16;
    factors.push('Persönlicher Kontakt');
  }
  if (hasGreeting && !input.hasUnsubscribeHeader) {
    score += 10;
    importance += 6;
    factors.push('Persönliche Anrede');
  }
  if (hasQuestionOrAction && !input.hasUnsubscribeHeader) {
    score += 16;
    urgency += 22;
    factors.push('Frage oder Handlungsbedarf');
  }
  if (isUrgent) {
    score += 24;
    importance += 18;
    urgency += 55;
    factors.push('Hinweis auf Frist / Dringlichkeit');
  }
  if (isOrder) {
    score += 26;
    importance += 24;
    factors.push('Bestellung oder Rechnung');
  }
  if (isEvent) {
    score += 24;
    importance += 20;
    urgency += 30;
    factors.push('Termin oder Einladung');
  }
  if (isSecurity) {
    score += 34;
    importance += 30;
    urgency += 45;
    factors.push('Sicherheitsrelevant');
  }

  for (const n of PROMO_CONTENT_PATTERNS) {
    if (n.regex.test(haystack)) {
      score += n.weight;
      importance += Math.round(n.weight * 0.6);
      factors.push(n.label);
    }
  }

  // Historical sender behavior boost/penalty
  if (senderProfile) {
    if (senderProfile.repliedCount > 0) {
      const boost = Math.min(24, senderProfile.repliedCount * 10);
      score += boost;
      importance += boost;
      factors.push(`Bisher ${senderProfile.repliedCount}× beantwortet`);
    }
    if (senderProfile.deletedUnreadCount > 0) {
      const pen = Math.min(25, senderProfile.deletedUnreadCount * 10);
      score -= pen;
      importance -= pen;
    }
    if (senderProfile.archivedCount > 1) {
      score -= 10;
    }
  }

  // Determine granular smartCategory
  let smartCategory: SmartCategory;
  if (isSecurity || (isUrgent && !input.hasUnsubscribeHeader && (looksPersonalName || input.isReplyThread))) {
    smartCategory = 'priority';
  } else if (isOrder) {
    smartCategory = 'orders';
  } else if (isEvent) {
    smartCategory = 'events';
  } else if (
    input.hasUnsubscribeHeader ||
    (PROMO_CONTENT_PATTERNS.some((p) => p.regex.test(haystack)) && !isOrder)
  ) {
    smartCategory = 'newsletter';
  } else if (isNotifSender || (isBulkSender && !isOrder)) {
    smartCategory = 'notifications';
  } else if (score >= getThreshold(sensitivity)) {
    smartCategory = 'relevant';
  } else {
    smartCategory = 'other';
  }

  const category = smartToPrimaryCategory(smartCategory);
  const needsReply =
    category === 'relevant' &&
    !isBulkSender &&
    !isNotifSender &&
    (hasQuestionOrAction || Boolean(input.isReplyThread));

  const reason =
    factors[0] ||
    (category === 'relevant' ? 'Direkte Zustellung' : 'Geringere Priorität');

  return {
    category,
    smartCategory,
    score: Math.max(-100, Math.min(100, Math.round(score))),
    importance: Math.max(0, Math.min(100, Math.round(importance))),
    urgency: Math.max(0, Math.min(100, Math.round(urgency))),
    needsReply,
    reason,
    factors: Array.from(new Set(factors)).slice(0, 4),
    source: 'smart',
  };
}

/**
 * Applies all enabled rules & smart classification in a single loop-safe pass,
 * returning updated messages AND accurate per-rule hit counts.
 */
export function applyRulesToMessages(
  messages: MailMessage[],
  rules: SortingRule[],
  sensitivity: SortingSensitivity,
  senderProfiles: SenderProfile[] = [],
  options?: {applyFolderActions?: boolean; accounts?: MailAccount[]}
): {messages: MailMessage[]; rules: SortingRule[]} {
  const hitMap = new Map<string, number>();
  const indexedSenders = new Map<string, SenderProfile>();
  for (const profile of senderProfiles) {
    const key = profile.email.toLowerCase();
    if (!indexedSenders.has(key)) indexedSenders.set(key, profile);
  }
  const indexedAccounts = new Map((options?.accounts ?? []).map(a => [a.id, a]));
  const sameStrings = (a: string[] | undefined, b: string[] | undefined) => a === b || (a !== undefined && b !== undefined && a.length === b.length && a.every((v, i) => v === b[i]));
  const preserve = (old: MailMessage, next: MailMessage) => {
    const keys = Object.keys(next) as Array<keyof MailMessage>;
    return keys.every(k => k === 'scoreFactors' || k === 'labels' ? sameStrings(old[k], next[k]) : k === 'moveTo' ? old.moveTo?.path === next.moveTo?.path && old.moveTo?.folder === next.moveTo?.folder : old[k] === next[k]) ? old : next;
  };

  const nextMessages = messages.map((msg) => {
    if (msg.folder === 'sent' || msg.folder === 'drafts') return msg;
    const res = classifyMessage(
      {
        fromEmail: msg.fromEmail,
        fromName: msg.fromName,
        toEmail: msg.toEmail,
        subject: msg.subject,
        body: msg.body,
        rawHeaders: msg.rawHeaders,
        hasUnsubscribeHeader: msg.hasUnsubscribeHeader,
        listUnsubscribeUrl: msg.listUnsubscribeUrl,
        listUnsubscribeMailto: msg.listUnsubscribeMailto,
        isReplyThread: msg.isReplyThread,
        attachments: msg.attachments,
      },
      rules,
      sensitivity,
      senderProfiles,
      indexedSenders
    );

    if (res.matchedRuleId) {
      hitMap.set(res.matchedRuleId, (hitMap.get(res.matchedRuleId) || 0) + 1);
    }

    // Respect single-message manual overrides unless an explicit rule matches
    if (msg.categorySource === 'manual' && res.source !== 'rule') {
      return preserve(msg, {
        ...msg,
        importance: res.importance,
        urgency: res.urgency,
        needsReply: msg.hasReplied ? false : res.needsReply,
      });
    }

    let nextFolder: MailFolder = msg.folder;
    let nextRead = msg.isRead;
    let nextStarred = msg.isStarred;
    let nextLabels = msg.labels ? [...msg.labels] : [];
    let moveTo = msg.moveTo;

    if (options?.applyFolderActions && res.appliedActions) {
      const own =
        msg.folder === 'inbox'
          ? serverFolderFor(
              indexedAccounts.get(msg.accountId),
              res.appliedActions.serverFolder
            )
          : null;
      if (own) {
        moveTo = own;
        nextFolder = own.folder;
      } else if (res.appliedActions.targetFolder && msg.folder === 'inbox') {
        nextFolder = res.appliedActions.targetFolder;
      } else if (res.appliedActions.archive && msg.folder === 'inbox') {
        nextFolder = 'archive';
      }
      if (res.appliedActions.markRead) nextRead = true;
      if (res.appliedActions.markStarred) nextStarred = true;
      if (res.appliedActions.label && !nextLabels.includes(res.appliedActions.label)) {
        nextLabels.push(res.appliedActions.label);
      }
    }

    return preserve(msg, {
      ...msg,
      folder: nextFolder,
      ...(moveTo ? {moveTo} : {}),
      category: res.category,
      smartCategory: res.smartCategory,
      categoryScore: res.score,
      importance: res.importance,
      urgency: res.urgency,
      needsReply: msg.hasReplied ? false : res.needsReply,
      categoryReason: res.reason,
      scoreFactors: res.factors,
      categorySource: res.source,
      isRead: nextRead,
      isStarred: nextStarred,
      labels: nextLabels.length > 0 ? nextLabels : undefined,
    });
  });

  const nextRules = rules.map((r) => {
    const hitCount = hitMap.get(r.id) || 0;
    return r.hitCount === hitCount ? r : {...r, hitCount};
  });

  return {messages: nextMessages, rules: nextRules};
}

export function getSenderDomain(email: string): string {
  return extractDomain(email);
}
