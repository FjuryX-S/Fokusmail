/**
 * Turns manual Relevant/Sonstiges moves into sender rules, so that all other
 * (and future) mails of the same sender follow.
 */

import type {MailCategory, MailMessage, SortingRule} from '../types/mail';

/** categoryReason values written by the app when the USER moved a mail. */
const USER_MOVE_REASONS = new Set(['Manuell verschoben', 'Mehrfachauswahl']);

export interface LearnedRules {
  rules: SortingRule[];
  /** Senders that received a new or changed rule. */
  added: number;
  /** Senders skipped because their mails were moved to both sides. */
  conflicts: number;
}

/** Own folder of a matching domain rule, so that a learned sender rule does not hide it. */
function domainFolder(rules: SortingRule[], sender: string): string | undefined {
  const domain = sender.split('@')[1] ?? '';
  return rules.find((r) => {
    const pattern = r.pattern.toLowerCase();
    return (
      r.enabled &&
      r.matchType === 'domain' &&
      r.actions?.serverFolder &&
      (domain === pattern || domain.endsWith(`.${pattern}`))
    );
  })?.actions?.serverFolder;
}

export function deriveSenderRules(
  messages: MailMessage[],
  rules: SortingRule[],
  now: number = Date.now()
): LearnedRules {
  const choices = new Map<string, {name: string; targets: Set<MailCategory>}>();
  for (const m of messages) {
    if (m.folder === 'sent' || m.folder === 'drafts') continue;
    if (m.categorySource !== 'manual' || !USER_MOVE_REASONS.has(m.categoryReason)) continue;
    const sender = m.fromEmail.trim().toLowerCase();
    if (!sender) continue;
    const entry = choices.get(sender) ?? {name: m.fromName || sender, targets: new Set()};
    entry.targets.add(m.category);
    choices.set(sender, entry);
  }

  let next = rules;
  let added = 0;
  let conflicts = 0;
  for (const [sender, {name, targets}] of choices) {
    if (targets.size > 1) {
      conflicts += 1;
      continue;
    }
    const target = [...targets][0];
    const isSenderRule = (r: SortingRule) =>
      r.matchType === 'sender' && r.pattern.toLowerCase() === sender;
    const existing = next.find(isSenderRule);
    if (existing && existing.enabled && existing.targetCategory === target) continue;
    added += 1;
    const id = `rule-${now}-${added}`;
    next = [
      {
        id,
        name: `Absender: ${name}`,
        enabled: true,
        matchMode: 'all',
        matchType: 'sender',
        pattern: sender,
        targetCategory: target,
        conditions: [{id: `c-${now}-${added}`, field: 'sender', operator: 'equals', value: sender}],
        actions: {
          ...existing?.actions,
          smartCategory: target,
          serverFolder: existing?.actions?.serverFolder ?? domainFolder(rules, sender),
        },
        createdAt: new Date(now).toISOString(),
        hitCount: 0,
      },
      ...next.filter((r) => !isSenderRule(r)),
    ];
  }
  return {rules: next, added, conflicts};
}

/** Number of mails whose tab or folder differs between two versions of the list. */
export function countMovedMessages(before: MailMessage[], after: MailMessage[]): number {
  const previous = new Map(before.map((m) => [m.id, m]));
  return after.reduce((sum, m) => {
    const old = previous.get(m.id);
    return old && (old.category !== m.category || old.folder !== m.folder) ? sum + 1 : sum;
  }, 0);
}
