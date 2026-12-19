import React, {useMemo, useState} from 'react';
import {Plus, SlidersHorizontal, Trash2} from 'lucide-react';
import {classifyMessage} from '../lib/categorizer';
import {MailCategory, SortingRule, SortingSensitivity} from '../types/mail';

interface RulesViewProps {
  rules: SortingRule[];
  sensitivity: SortingSensitivity;
  focusedInboxEnabled: boolean;
  relevantCount: number;
  otherCount: number;
  onChangeSensitivity: (val: SortingSensitivity) => void;
  onToggleFocusedInbox: (val: boolean) => void;
  onAddRule: (rule: Omit<SortingRule, 'id' | 'createdAt' | 'hitCount'>) => void;
  onDeleteRule: (id: string) => void;
}

export const RulesView: React.FC<RulesViewProps> = ({
  rules,
  sensitivity,
  focusedInboxEnabled,
  relevantCount,
  otherCount,
  onChangeSensitivity,
  onToggleFocusedInbox,
  onAddRule,
  onDeleteRule,
}) => {
  const [matchType, setMatchType] = useState<'sender' | 'domain' | 'keyword'>('sender');
  const [pattern, setPattern] = useState('');
  const [targetCategory, setTargetCategory] = useState<MailCategory>('relevant');

  // Interactive test simulator
  const [testSender, setTestSender] = useState('angebote@beispiel-shop.de');
  const [testSubject, setTestSubject] = useState('Nur heute: 25 % Rabatt im Winter-Sale');
  const [testBody, setTestBody] = useState('Jetzt entdecken und mit unserem Gutschein sparen. Abmelden jederzeit.');

  const testResult = useMemo(
    () =>
      classifyMessage(
        {
          fromEmail: testSender,
          fromName: testSender.split('@')[0] || 'Absender',
          subject: testSubject,
          body: testBody,
        },
        rules,
        sensitivity
      ),
    [testSender, testSubject, testBody, rules, sensitivity]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = pattern.trim().toLowerCase();
    if (!cleaned) return;
    onAddRule({
      matchType,
      pattern: matchType === 'domain' ? cleaned.replace(/^@/, '') : cleaned,
      targetCategory,
    });
    setPattern('');
  };

  return (
    <div className="flex-1 overflow-y-auto mail-scroll bg-[var(--md-bg)] px-4 sm:px-8 py-6 pb-24 lg:pb-10 anim-fade-up">
      <div className="max-w-4xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-[var(--md-text)]">Sortierregeln</h1>
          <p className="mt-1 text-sm text-[var(--md-text-muted)]">
            Steuere, wie FokusPost eingehende Nachrichten ressourcenschonend direkt auf deinem Gerät in{' '}
            <strong className="text-[var(--md-text)]">Relevant</strong> und{' '}
            <strong className="text-[var(--md-text)]">Sonstiges</strong> aufteilt.
          </p>
        </div>

        {/* Summary strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-3xl bg-[var(--md-surface)] p-5 border border-[var(--md-outline)]">
            <div className="text-xs font-medium text-[var(--md-text-muted)]">In Relevant</div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-[var(--md-text)]">
              {relevantCount}
            </div>
            <div className="mt-1 text-xs text-[var(--md-text-muted)]">Wichtige Nachrichten</div>
          </div>
          <div className="rounded-3xl bg-[var(--md-surface)] p-5 border border-[var(--md-outline)]">
            <div className="text-xs font-medium text-[var(--md-text-muted)]">In Sonstiges</div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-[var(--md-text)]">
              {otherCount}
            </div>
            <div className="mt-1 text-xs text-[var(--md-text-muted)]">Newsletter & Hinweise</div>
          </div>
          <div className="rounded-3xl bg-[var(--md-surface)] p-5 border border-[var(--md-outline)]">
            <div className="text-xs font-medium text-[var(--md-text-muted)]">Aktive Regeln</div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-[var(--md-text)]">
              {rules.length}
            </div>
            <div className="mt-1 text-xs text-[var(--md-text-muted)]">Lernen beim Verschieben mit</div>
          </div>
        </div>

        {/* Sorting mode */}
        <section className="rounded-3xl bg-[var(--md-surface)] p-5 sm:p-6 border border-[var(--md-outline)] space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-[var(--md-text)] flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-[var(--md-primary)]" />
                Posteingang mit Relevanz
              </h2>
              <p className="mt-1 text-sm text-[var(--md-text-muted)]">
                Wie in Outlook wird der Posteingang in die Reiter „Relevant“ und „Sonstiges“ getrennt.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={focusedInboxEnabled}
              onClick={() => onToggleFocusedInbox(!focusedInboxEnabled)}
              className={`relative h-8 w-14 shrink-0 rounded-full transition-colors cursor-pointer ${
                focusedInboxEnabled
                  ? 'bg-[var(--md-primary)]'
                  : 'bg-[var(--md-surface-container-high)]'
              }`}
            >
              <span
                className={`block h-6 w-6 rounded-full bg-white shadow-sm transition-transform ${
                  focusedInboxEnabled ? 'translate-x-7' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          <div className="pt-4 border-t border-[var(--md-outline)]">
            <div className="text-xs font-medium text-[var(--md-text-muted)] mb-2.5">
              Filter-Empfindlichkeit
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                [
                  {
                    id: 'balanced',
                    title: 'Ausgewogen',
                    desc: 'Empfohlen · Kontakte, Termine & Rechnungen in Relevant.',
                  },
                  {
                    id: 'strict',
                    title: 'Streng',
                    desc: 'Nur klare persönliche oder dringende Mails in Relevant.',
                  },
                  {
                    id: 'all_relevant',
                    title: 'Minimal',
                    desc: 'Sortiert nur nach deinen eigenen Regeln aus.',
                  },
                ] as const
              ).map((opt) => {
                const active = sensitivity === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChangeSensitivity(opt.id)}
                    className={`rounded-2xl p-3.5 text-left transition cursor-pointer border ${
                      active
                        ? 'bg-[var(--md-primary-container)] border-transparent text-[var(--md-on-primary-container)]'
                        : 'bg-[var(--md-surface-subtle)] border-transparent text-[var(--md-text)] hover:bg-[var(--md-surface-container-high)]'
                    }`}
                  >
                    <div className="text-sm font-semibold">{opt.title}</div>
                    <div
                      className={`mt-1 text-xs leading-snug ${
                        active ? 'opacity-85' : 'text-[var(--md-text-muted)]'
                      }`}
                    >
                      {opt.desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Add rule */}
        <section className="rounded-3xl bg-[var(--md-surface)] p-5 sm:p-6 border border-[var(--md-outline)]">
          <h2 className="text-base font-semibold text-[var(--md-text)]">Eigene Regeln</h2>
          <p className="mt-1 text-sm text-[var(--md-text-muted)]">
            Regeln haben Vorrang vor der automatischen Erkennung und sortieren bestehende Mails sofort neu.
          </p>

          <form onSubmit={handleSubmit} className="mt-4 grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <select
              value={matchType}
              onChange={(e) => setMatchType(e.target.value as 'sender' | 'domain' | 'keyword')}
              className="sm:col-span-3 min-h-[44px] rounded-2xl bg-[var(--md-surface-subtle)] px-3.5 text-sm text-[var(--md-text)] focus:outline-none focus:ring-2 focus:ring-[var(--md-primary)]/40"
              aria-label="Regeltyp"
            >
              <option value="sender" className="bg-[var(--md-surface)]">Absender</option>
              <option value="domain" className="bg-[var(--md-surface)]">Domain</option>
              <option value="keyword" className="bg-[var(--md-surface)]">Schlüsselwort</option>
            </select>

            <input
              type="text"
              value={pattern}
              onChange={(e) => setPattern(e.target.value)}
              placeholder={
                matchType === 'sender'
                  ? 'name@beispiel.de'
                  : matchType === 'domain'
                    ? 'beispiel.de'
                    : 'z. B. Rechnung'
              }
              className="sm:col-span-5 min-h-[44px] rounded-2xl bg-[var(--md-surface-subtle)] px-4 text-sm text-[var(--md-text)] placeholder:text-[var(--md-text-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--md-primary)]/40"
            />

            <select
              value={targetCategory}
              onChange={(e) => setTargetCategory(e.target.value as MailCategory)}
              className="sm:col-span-2 min-h-[44px] rounded-2xl bg-[var(--md-surface-subtle)] px-3 text-sm text-[var(--md-text)] focus:outline-none focus:ring-2 focus:ring-[var(--md-primary)]/40"
              aria-label="Zielkategorie"
            >
              <option value="relevant" className="bg-[var(--md-surface)]">Relevant</option>
              <option value="other" className="bg-[var(--md-surface)]">Sonstiges</option>
            </select>

            <button
              type="submit"
              className="sm:col-span-2 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-2xl bg-[var(--md-primary)] text-sm font-medium text-[var(--md-on-primary)] hover:bg-[var(--md-primary-hover)] transition cursor-pointer whitespace-nowrap px-3"
            >
              <Plus className="h-4 w-4" />
              Anlegen
            </button>
          </form>

          <div className="mt-5 divide-y divide-[var(--md-outline)]">
            {rules.length === 0 ? (
              <p className="py-6 text-center text-sm text-[var(--md-text-muted)]">
                Noch keine eigenen Regeln angelegt. Verschiebe eine Nachricht mit „Immer nach …“, um hier automatisch Regeln zu sammeln.
              </p>
            ) : (
              rules.map((rule) => (
                <div
                  key={rule.id}
                  className="flex items-center justify-between gap-3 py-3.5"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[var(--md-text)] truncate">
                      {rule.matchType === 'domain' ? `@${rule.pattern}` : rule.pattern}
                    </div>
                    <div className="mt-0.5 text-xs text-[var(--md-text-muted)] flex items-center gap-1.5">
                      <span>
                        {rule.matchType === 'sender'
                          ? 'Absender'
                          : rule.matchType === 'domain'
                            ? 'Domain'
                            : 'Schlüsselwort'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-[var(--md-primary)]">
                        Immer in {rule.targetCategory === 'relevant' ? 'Relevant' : 'Sonstiges'}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteRule(rule.id)}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-rose-50 hover:text-rose-700 dark:hover:bg-rose-950/50 dark:hover:text-rose-300 cursor-pointer shrink-0"
                    aria-label="Regel löschen"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Live test classifier */}
        <section className="rounded-3xl bg-[var(--md-surface)] p-5 sm:p-6 border border-[var(--md-outline)]">
          <h2 className="text-base font-semibold text-[var(--md-text)]">Sortier-Test</h2>
          <p className="mt-1 text-sm text-[var(--md-text-muted)]">
            Prüfe sofort, in welchen Reiter eine Beispiel-Mail einsortiert würde.
          </p>

          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              value={testSender}
              onChange={(e) => setTestSender(e.target.value)}
              placeholder="Absender-E-Mail"
              className="min-h-[44px] rounded-2xl bg-[var(--md-surface-subtle)] px-4 text-sm text-[var(--md-text)] focus:outline-none focus:ring-2 focus:ring-[var(--md-primary)]/40"
            />
            <input
              type="text"
              value={testSubject}
              onChange={(e) => setTestSubject(e.target.value)}
              placeholder="Betreff"
              className="min-h-[44px] rounded-2xl bg-[var(--md-surface-subtle)] px-4 text-sm text-[var(--md-text)] focus:outline-none focus:ring-2 focus:ring-[var(--md-primary)]/40"
            />
          </div>
          <textarea
            rows={2}
            value={testBody}
            onChange={(e) => setTestBody(e.target.value)}
            placeholder="Kurzer Nachrichtentext…"
            className="mt-3 w-full rounded-2xl bg-[var(--md-surface-subtle)] px-4 py-3 text-sm text-[var(--md-text)] focus:outline-none focus:ring-2 focus:ring-[var(--md-primary)]/40"
          />

          <div className="mt-4 rounded-2xl bg-[var(--md-surface-subtle)] px-4 py-3.5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs text-[var(--md-text-muted)]">Ergebnis</div>
              <div className="text-sm font-semibold text-[var(--md-text)]">
                Landet in „{testResult.category === 'relevant' ? 'Relevant' : 'Sonstiges'}“
              </div>
            </div>
            <div className="text-xs text-[var(--md-text-muted)]">
              {testResult.reason} · Prioritätswert{' '}
              <span className="font-mono tabular-nums text-[var(--md-text)]">
                {testResult.score}
              </span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
