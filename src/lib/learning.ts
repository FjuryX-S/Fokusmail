/**
 * Lernende Absenderprofile, Regelvorschläge, Regelkonflikt-Erkennung und Nachfass-Hinweise.
 */
import {
  LearningSuggestion,
  MailMessage,
  SenderDisposition,
  SenderProfile,
  SortingRule,
} from '../types/mail';
import {getSenderDomain} from './categorizer';

export function upsertSenderProfile(
  profiles: SenderProfile[],
  email: string,
  displayName: string,
  mutate: (current: SenderProfile) => SenderProfile
): SenderProfile[] {
  const key = email.toLowerCase().trim();
  const idx = profiles.findIndex((p) => p.email.toLowerCase() === key);
  const base: SenderProfile =
    idx >= 0
      ? profiles[idx]
      : {
          email: key,
          displayName: displayName || key,
          disposition: 'default',
          isVip: false,
          isBlocked: false,
          repliedCount: 0,
          archivedCount: 0,
          deletedUnreadCount: 0,
          spamCount: 0,
          openedCount: 0,
          lastInteractionAt: new Date().toISOString(),
        };

  const updated = mutate({
    ...base,
    displayName: displayName || base.displayName,
    lastInteractionAt: new Date().toISOString(),
  });

  if (idx >= 0) {
    const copy = [...profiles];
    copy[idx] = updated;
    return copy;
  }
  return [updated, ...profiles];
}

export function applyDispositionToProfile(
  profiles: SenderProfile[],
  email: string,
  displayName: string,
  disposition: SenderDisposition,
  folderOverride?: SenderProfile['folderOverride']
): SenderProfile[] {
  return upsertSenderProfile(profiles, email, displayName, (p) => ({
    ...p,
    disposition,
    folderOverride,
    isVip: disposition === 'vip' ? true : disposition === 'blocked' ? false : p.isVip,
    isBlocked: disposition === 'blocked',
  }));
}

/**
 * Generates transparent, consent-based rule suggestions from repeated user actions.
 * Never mutates rules automatically!
 */
export function generateLearningSuggestions(
  profiles: SenderProfile[],
  existingRules: SortingRule[],
  existingSuggestions: LearningSuggestion[]
): LearningSuggestion[] {
  const next = [...existingSuggestions];

  const hasSuggestion = (email: string, action: LearningSuggestion['suggestedAction']) =>
    next.some(
      (s) => s.senderEmail.toLowerCase() === email.toLowerCase() && s.suggestedAction === action
    );

  const hasSenderRule = (email: string) =>
    existingRules.some(
      (r) =>
        (r.enabled ?? true) &&
        ((r.matchType === 'sender' && r.pattern.toLowerCase() === email.toLowerCase()) ||
          (r.conditions || []).some(
            (c) => c.field === 'sender' && c.value.toLowerCase() === email.toLowerCase()
          ))
    );

  for (const p of profiles) {
    if (p.disposition !== 'default' || hasSenderRule(p.email)) continue;

    if (p.deletedUnreadCount >= 2 && !hasSuggestion(p.email, 'always_newsletter')) {
      next.unshift({
        id: `sug-news-${p.email}`,
        senderEmail: p.email,
        senderName: p.displayName,
        suggestedAction: 'always_newsletter',
        reason: `Du hast ${p.deletedUnreadCount}× Nachrichten dieses Absenders ungelesen gelöscht.`,
        createdAt: new Date().toISOString(),
      });
    } else if (p.archivedCount >= 2 && !hasSuggestion(p.email, 'always_archive')) {
      next.unshift({
        id: `sug-arch-${p.email}`,
        senderEmail: p.email,
        senderName: p.displayName,
        suggestedAction: 'always_archive',
        reason: `Du hast ${p.archivedCount}× Nachrichten dieses Absenders direkt archiviert.`,
        createdAt: new Date().toISOString(),
      });
    } else if (p.repliedCount >= 2 && !p.isVip && !hasSuggestion(p.email, 'mark_vip')) {
      next.unshift({
        id: `sug-vip-${p.email}`,
        senderEmail: p.email,
        senderName: p.displayName,
        suggestedAction: 'mark_vip',
        reason: `Du hast ${p.repliedCount}× direkt auf diesen Kontakt geantwortet.`,
        createdAt: new Date().toISOString(),
      });
    } else if (p.spamCount >= 2 && !hasSuggestion(p.email, 'block_spam')) {
      next.unshift({
        id: `sug-spam-${p.email}`,
        senderEmail: p.email,
        senderName: p.displayName,
        suggestedAction: 'block_spam',
        reason: `Du hast ${p.spamCount}× Nachrichten dieses Absenders als Spam markiert.`,
        createdAt: new Date().toISOString(),
      });
    }
  }

  return next.slice(0, 12);
}

export interface RuleConflict {
  ruleAId: string;
  ruleBId: string;
  message: string;
}

/**
 * Detects conflicting enabled rules targeting the same sender/domain with different outcomes.
 */
export function detectRuleConflicts(rules: SortingRule[]): RuleConflict[] {
  const active = rules.filter((r) => r.enabled ?? true);
  const conflicts: RuleConflict[] = [];

  const ruleKey = (r: SortingRule): string | null => {
    if (r.conditions && r.conditions.length === 1) {
      const c = r.conditions[0];
      if (
        (c.field === 'sender' || c.field === 'domain') &&
        (c.operator === 'equals' || c.operator === 'contains')
      ) {
        return `${c.field}:${c.value.toLowerCase().replace(/^@/, '')}`;
      }
      return null;
    }
    if (r.matchType === 'sender' || r.matchType === 'domain') {
      return `${r.matchType}:${r.pattern.toLowerCase().replace(/^@/, '')}`;
    }
    return null;
  };

  const ruleOutcome = (r: SortingRule): string => {
    const cat = r.actions?.smartCategory || r.targetCategory;
    const folder = r.actions?.targetFolder || (r.actions?.archive ? 'archive' : '');
    return `${cat}|${folder}`;
  };

  for (let i = 0; i < active.length; i++) {
    const kA = ruleKey(active[i]);
    if (!kA) continue;
    for (let j = i + 1; j < active.length; j++) {
      const kB = ruleKey(active[j]);
      if (!kB || kA !== kB) continue;
      if (ruleOutcome(active[i]) !== ruleOutcome(active[j])) {
        conflicts.push({
          ruleAId: active[i].id,
          ruleBId: active[j].id,
          message: `Konflikt für „${kA.split(':')[1]}“: Zwei aktive Regeln weisen unterschiedliche Ziele zu. Die obere Regel hat Vorrang.`,
        });
      }
    }
  }
  return conflicts;
}

/**
 * Detects sent emails awaiting a reply beyond threshold days or with manual followUpAt due.
 */
export function detectPendingFollowUps(
  messages: MailMessage[],
  defaultDays = 3
): MailMessage[] {
  const now = Date.now();
  const thresholdMs = Math.max(1, defaultDays) * 86_400_000;

  return messages.filter((msg) => {
    if (msg.folder !== 'sent') return false;
    // Check if recipient already sent a newer message back
    const recipient = msg.toEmail.toLowerCase();
    const sentTime = new Date(msg.receivedAt).getTime();
    const gotReply = messages.some(
      (other) =>
        other.folder === 'inbox' &&
        other.fromEmail.toLowerCase() === recipient &&
        new Date(other.receivedAt).getTime() > sentTime
    );
    if (gotReply) return false;

    if (msg.followUpAt) {
      return new Date(msg.followUpAt).getTime() <= now;
    }

    // Suggest follow-up if old enough and mentions question/request
    const looksLikeWaiting =
      /\?|\b(rückmeldung|freigabe|bescheid|prüfen|antwort|termin)\b/i.test(
        `${msg.subject}\n${msg.body}`
      );
    return looksLikeWaiting && now - sentTime >= thresholdMs;
  });
}

export function formatDomainHint(email: string): string {
  return getSenderDomain(email);
}
