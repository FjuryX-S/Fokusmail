import React, {useMemo, useState} from 'react';
import {
  AlertTriangle,
  Check,
  Play,
  Plus,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import {classifyMessage, SMART_CATEGORY_LABELS, smartToPrimaryCategory} from '../lib/categorizer';
import {detectRuleConflicts} from '../lib/learning';
import {
  LearningSuggestion,
  MailFolder,
  RuleCondition,
  RuleConditionField,
  RuleConditionOperator,
  SenderDisposition,
  SenderProfile,
  SmartCategory,
  SortingRule,
  SortingSensitivity,
  MailAccount,
} from '../types/mail';
import {NewFolderForm, type CreateFolderResult} from './NewFolderForm';
import {ownFolderOptions} from '../lib/serverFolders';

interface RulesViewProps {
  accounts: MailAccount[];
  onCreateFolder: (accountId: string, name: string) => Promise<CreateFolderResult>;
  rules: SortingRule[];
  senderProfiles: SenderProfile[];
  suggestions: LearningSuggestion[];
  sensitivity: SortingSensitivity;
  focusedInboxEnabled: boolean;
  relevantCount: number;
  otherCount: number;
  onChangeSensitivity: (val: SortingSensitivity) => void;
  onToggleFocusedInbox: (val: boolean) => void;
  onAddRule: (rule: Omit<SortingRule, 'id' | 'createdAt' | 'hitCount'>) => void;
  onToggleRule: (id: string) => void;
  onDeleteRule: (id: string) => void;
  onApplyAllRules: () => void;
  onAcceptSuggestion: (id: string) => void;
  onDismissSuggestion: (id: string) => void;
  onUpdateSenderDisposition: (email: string, name: string, disp: SenderDisposition) => void;
}

const FIELD_LABELS: Record<RuleConditionField, string> = {
  sender: 'Absender',
  recipient: 'Empfänger',
  domain: 'Domain',
  subject: 'Betreff',
  body: 'Inhalt',
  keyword: 'Schlüsselwort',
  hasAttachment: 'Hat Anhang',
  attachmentType: 'Dateityp',
  isNewsletter: 'Ist Newsletter',
  isVip: 'Ist VIP',
};

const BOOLEAN_FIELDS = new Set<RuleConditionField>(['hasAttachment', 'isNewsletter', 'isVip']);

export const RulesView: React.FC<RulesViewProps> = ({
  rules,
  senderProfiles,
  suggestions,
  sensitivity,
  focusedInboxEnabled,
  relevantCount,
  otherCount,
  onChangeSensitivity,
  onToggleFocusedInbox,
  onAddRule,
  onToggleRule,
  onDeleteRule,
  onApplyAllRules,
  onAcceptSuggestion,
  onDismissSuggestion,
  onUpdateSenderDisposition,
  accounts,
  onCreateFolder,
}) => {
  const [ruleName, setRuleName] = useState('');
  const [matchMode, setMatchMode] = useState<'all' | 'any'>('all');
  const [conditions, setConditions] = useState<RuleCondition[]>([
    {id: 'nc-1', field: 'domain', operator: 'equals', value: ''},
  ]);
  const [targetSmart, setTargetSmart] = useState<SmartCategory>('orders');
  const [targetFolder, setTargetFolder] = useState<'' | MailFolder>('');
  const [serverFolder, setServerFolder] = useState('');
  const ownFolders = useMemo(() => ownFolderOptions(accounts), [accounts]);
  const [markRead, setMarkRead] = useState(false);
  const [markStarred, setMarkStarred] = useState(false);
  const [actionLabel, setActionLabel] = useState('');

  // Interactive 3-axis test simulator
  const [testSender, setTestSender] = useState('angebote@beispiel-shop.de');
  const [testSubject, setTestSubject] = useState('Nur heute: 25 % Rabatt im Winter-Sale');
  const [testBody, setTestBody] = useState('Jetzt entdecken und mit unserem Gutschein sparen. Abmelden jederzeit.');

  const conflicts = useMemo(() => detectRuleConflicts(rules), [rules]);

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
        sensitivity,
        senderProfiles
      ),
    [testSender, testSubject, testBody, rules, sensitivity, senderProfiles]
  );

  const addCondition = () => {
    setConditions((prev) => [
      ...prev,
      {
        id: `nc-${Date.now()}`,
        field: 'subject',
        operator: 'contains',
        value: '',
      },
    ]);
  };

  const updateCondition = (id: string, patch: Partial<RuleCondition>) => {
    setConditions((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        const next = {...c, ...patch};
        if (patch.field && BOOLEAN_FIELDS.has(patch.field)) {
          next.operator = 'isTrue';
          next.value = 'true';
        }
        return next;
      })
    );
  };

  const removeCondition = (id: string) => {
    setConditions((prev) => (prev.length > 1 ? prev.filter((c) => c.id !== id) : prev));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = conditions.filter((c) => BOOLEAN_FIELDS.has(c.field) || c.value.trim().length > 0);
    if (cleaned.length === 0) return;

    const first = cleaned[0];
    const matchType =
      first.field === 'sender'
        ? 'sender'
        : first.field === 'domain'
          ? 'domain'
          : 'keyword';

    onAddRule({
      name: ruleName.trim() || `${FIELD_LABELS[first.field]} → ${SMART_CATEGORY_LABELS[targetSmart]}`,
      enabled: true,
      matchMode,
      matchType,
      pattern: first.value.trim().toLowerCase().replace(/^@/, ''),
      targetCategory: smartToPrimaryCategory(targetSmart),
      conditions: cleaned.map((c) => ({...c, value: c.value.trim()})),
      actions: {
        smartCategory: targetSmart,
        targetFolder: targetFolder || undefined,
        serverFolder: serverFolder || undefined,
        markRead: markRead || undefined,
        markStarred: markStarred || undefined,
        label: actionLabel.trim() || undefined,
      },
    });

    setRuleName('');
    setConditions([{id: `nc-${Date.now()}`, field: 'domain', operator: 'equals', value: ''}]);
    setTargetFolder('');
    setServerFolder('');
    setMarkRead(false);
    setMarkStarred(false);
    setActionLabel('');
  };

  const activeSuggestions = suggestions.filter((s) => !s.dismissed);
  const managedSenders = senderProfiles.filter(
    (p) => p.disposition !== 'default' || p.isVip || p.isBlocked
  );

  return (
    <div className="flex-1 overflow-y-auto mail-scroll bg-[var(--md-bg)] px-4 sm:px-8 py-6 pb-24 lg:pb-10 anim-fade-up">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-[var(--md-text)]">Sortierregeln & Lernen</h1>
            <p className="mt-1 text-sm text-[var(--md-text-muted)]">
              Steuere, wie FokusMail Nachrichten lokal, transparent und konfliktfrei sortiert.
            </p>
          </div>
          <button
            type="button"
            onClick={onApplyAllRules}
            className="min-h-[42px] inline-flex items-center gap-2 rounded-full bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] px-4 text-xs font-semibold hover:opacity-90 cursor-pointer whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5" />
            Auf vorhandene Mails anwenden
          </button>
        </div>

        {/* Summary strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-3xl bg-[var(--md-surface)] p-4 border border-[var(--md-outline)]">
            <div className="text-xs font-medium text-[var(--md-text-muted)]">Relevant</div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-[var(--md-text)]">
              {relevantCount}
            </div>
          </div>
          <div className="rounded-3xl bg-[var(--md-surface)] p-4 border border-[var(--md-outline)]">
            <div className="text-xs font-medium text-[var(--md-text-muted)]">Sonstiges</div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-[var(--md-text)]">
              {otherCount}
            </div>
          </div>
          <div className="rounded-3xl bg-[var(--md-surface)] p-4 border border-[var(--md-outline)]">
            <div className="text-xs font-medium text-[var(--md-text-muted)]">Aktive Regeln</div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-[var(--md-text)]">
              {rules.filter((r) => r.enabled ?? true).length}
            </div>
          </div>
          <div className="rounded-3xl bg-[var(--md-surface)] p-4 border border-[var(--md-outline)]">
            <div className="text-xs font-medium text-[var(--md-text-muted)]">Lernvorschläge</div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-[var(--md-text)]">
              {activeSuggestions.length}
            </div>
          </div>
        </div>

        {/* Consent-based Learning Suggestions */}
        {activeSuggestions.length > 0 && (
          <section className="rounded-3xl bg-[var(--md-surface)] p-5 sm:p-6 border border-[var(--md-outline)] space-y-3">
            <div>
              <h2 className="text-base font-semibold text-[var(--md-text)]">
                Lernvorschläge (wartet auf deine Zustimmung)
              </h2>
              <p className="mt-0.5 text-xs text-[var(--md-text-muted)]">
                FokusMail ändert keine Regeln ohne deine ausdrückliche Bestätigung.
              </p>
            </div>
            <div className="divide-y divide-[var(--md-outline)]">
              {activeSuggestions.map((s) => (
                <div
                  key={s.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[var(--md-text)] truncate">
                      {s.senderName} ({s.senderEmail})
                    </div>
                    <div className="text-xs text-[var(--md-text-muted)] mt-0.5">{s.reason}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onAcceptSuggestion(s.id)}
                      className="min-h-[36px] inline-flex items-center gap-1 rounded-full bg-[var(--md-primary)] px-3.5 text-xs font-medium text-[var(--md-on-primary)] cursor-pointer"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Übernehmen
                    </button>
                    <button
                      type="button"
                      onClick={() => onDismissSuggestion(s.id)}
                      className="min-h-[36px] px-3 rounded-full text-xs font-medium text-[var(--md-text-muted)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
                    >
                      Ignorieren
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Rule conflicts warning */}
        {conflicts.length > 0 && (
          <div className="rounded-2xl bg-amber-50 dark:bg-amber-950/40 p-4 flex items-start gap-3 text-xs text-amber-900 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-semibold">Regelkonflikt erkannt</div>
              {conflicts.map((c, idx) => (
                <p key={idx}>{c.message}</p>
              ))}
            </div>
          </div>
        )}

        {/* Sorting mode */}
        <section className="rounded-3xl bg-[var(--md-surface)] p-5 sm:p-6 border border-[var(--md-outline)] space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-[var(--md-text)] flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-[var(--md-primary)]" />
                Intelligenter Posteingang
              </h2>
              <p className="mt-1 text-sm text-[var(--md-text-muted)]">
                Trennt Nachrichten übersichtlich in Relevant, Priorität, Bestellungen, Termine, Newsletter & Sonstiges.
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

          <div className="pt-4 border-t border-[var(--md-outline)] grid grid-cols-1 sm:grid-cols-3 gap-2">
            {(
              [
                {id: 'balanced', title: 'Ausgewogen', desc: 'Kontakte, Termine & Rechnungen in Relevant.'},
                {id: 'strict', title: 'Streng', desc: 'Nur klare persönliche oder dringende Mails.'},
                {id: 'all_relevant', title: 'Minimal', desc: 'Sortiert nur nach deinen eigenen Regeln.'},
              ] as const
            ).map((opt) => {
              const active = sensitivity === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeSensitivity(opt.id)}
                  className={`rounded-2xl p-3.5 text-left transition cursor-pointer ${
                    active
                      ? 'bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)]'
                      : 'bg-[var(--md-surface-subtle)] text-[var(--md-text)] hover:bg-[var(--md-surface-container-high)]'
                  }`}
                >
                  <div className="text-sm font-semibold">{opt.title}</div>
                  <div className={`mt-1 text-xs leading-snug ${active ? 'opacity-85' : 'text-[var(--md-text-muted)]'}`}>
                    {opt.desc}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Combined Rule Editor (WENN ... UND/ODER ... DANN ...) */}
        <section className="rounded-3xl bg-[var(--md-surface)] p-5 sm:p-6 border border-[var(--md-outline)]">
          <h2 className="text-base font-semibold text-[var(--md-text)]">Erweiterter Regel-Editor</h2>
          <p className="mt-1 text-xs text-[var(--md-text-muted)]">
            Kombiniere mehrere Bedingungen mit UND/ODER. Regeln laufen einmalig ohne Endlosschleifen und haben Vorrang vor der Automatik.
          </p>

          <form onSubmit={handleSubmit} className="mt-4 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                placeholder="Regelname (optional)"
                className="sm:col-span-2 min-h-[42px] rounded-2xl bg-[var(--md-surface-subtle)] px-4 text-sm text-[var(--md-text)] placeholder:text-[var(--md-text-muted)] focus:outline-none"
              />
              <select
                value={matchMode}
                onChange={(e) => setMatchMode(e.target.value as 'all' | 'any')}
                className="min-h-[42px] rounded-2xl bg-[var(--md-surface-subtle)] px-3.5 text-xs font-medium text-[var(--md-text)] focus:outline-none"
              >
                <option value="all" className="bg-[var(--md-surface)]">ALLE Bedingungen (UND)</option>
                <option value="any" className="bg-[var(--md-surface)]">EINE Bedingung (ODER)</option>
              </select>
            </div>

            <div className="space-y-2">
              {conditions.map((cond) => {
                const isBool = BOOLEAN_FIELDS.has(cond.field);
                return (
                  <div key={cond.id} className="grid grid-cols-12 gap-2 items-center">
                    <select
                      value={cond.field}
                      onChange={(e) =>
                        updateCondition(cond.id, {field: e.target.value as RuleConditionField})
                      }
                      className="col-span-4 sm:col-span-3 min-h-[40px] rounded-xl bg-[var(--md-surface-subtle)] px-2.5 text-xs text-[var(--md-text)] focus:outline-none"
                    >
                      {(Object.keys(FIELD_LABELS) as RuleConditionField[]).map((k) => (
                        <option key={k} value={k} className="bg-[var(--md-surface)]">
                          {FIELD_LABELS[k]}
                        </option>
                      ))}
                    </select>

                    {!isBool ? (
                      <>
                        <select
                          value={cond.operator}
                          onChange={(e) =>
                            updateCondition(cond.id, {
                              operator: e.target.value as RuleConditionOperator,
                            })
                          }
                          className="col-span-4 sm:col-span-3 min-h-[40px] rounded-xl bg-[var(--md-surface-subtle)] px-2.5 text-xs text-[var(--md-text)] focus:outline-none"
                        >
                          <option value="contains" className="bg-[var(--md-surface)]">enthält</option>
                          <option value="equals" className="bg-[var(--md-surface)]">ist gleich</option>
                          <option value="startsWith" className="bg-[var(--md-surface)]">beginnt mit</option>
                        </select>
                        <input
                          type="text"
                          value={cond.value}
                          onChange={(e) => updateCondition(cond.id, {value: e.target.value})}
                          placeholder="Wert eingeben…"
                          className="col-span-3 sm:col-span-5 min-h-[40px] rounded-xl bg-[var(--md-surface-subtle)] px-3 text-xs text-[var(--md-text)] focus:outline-none"
                        />
                      </>
                    ) : (
                      <div className="col-span-7 sm:col-span-8 text-xs text-[var(--md-text-muted)] px-2">
                        trifft zu
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => removeCondition(cond.id)}
                      disabled={conditions.length === 1}
                      className="col-span-1 min-h-[36px] flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-subtle)] disabled:opacity-30 cursor-pointer"
                      aria-label="Bedingung entfernen"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}

              <button
                type="button"
                onClick={addCondition}
                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--md-primary)] hover:underline cursor-pointer pt-1"
              >
                <Plus className="h-3.5 w-3.5" />
                Weitere Bedingung hinzufügen
              </button>
            </div>

            {/* THEN actions */}
            <div className="pt-3 border-t border-[var(--md-outline)] space-y-3">
              <div className="text-xs font-semibold text-[var(--md-text)]">DANN Aktionen ausführen:</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <select
                  value={targetSmart}
                  onChange={(e) => setTargetSmart(e.target.value as SmartCategory)}
                  className="min-h-[42px] rounded-2xl bg-[var(--md-surface-subtle)] px-3 text-xs text-[var(--md-text)] focus:outline-none"
                >
                  {(Object.keys(SMART_CATEGORY_LABELS) as SmartCategory[]).map((k) => (
                    <option key={k} value={k} className="bg-[var(--md-surface)]">
                      Kategorie: {SMART_CATEGORY_LABELS[k]}
                    </option>
                  ))}
                </select>
                <select
                  value={serverFolder ? `own:${serverFolder}` : targetFolder}
                  aria-label="Zielordner"
                  onChange={(e) => {
                    const value = e.target.value;
                    const own = value.startsWith('own:');
                    setServerFolder(own ? value.slice(4) : '');
                    setTargetFolder(own ? '' : (value as '' | MailFolder));
                  }}
                  className="min-h-[42px] rounded-2xl bg-[var(--md-surface-subtle)] px-3 text-xs text-[var(--md-text)] focus:outline-none"
                >
                  <option value="" className="bg-[var(--md-surface)]">Ordner beibehalten</option>
                  <option value="invoices" className="bg-[var(--md-surface)]">Ordner: Rechnungen</option>
                  <option value="archive" className="bg-[var(--md-surface)]">Archivieren</option>
                  <option value="spam" className="bg-[var(--md-surface)]">In Spam</option>
                  {ownFolders.length > 0 && (
                    <optgroup label="Eigene Ordner im Postfach">
                      {ownFolders.map((f) => (
                        <option key={f.path} value={`own:${f.path}`} className="bg-[var(--md-surface)]">
                          Ordner: {f.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
                <input
                  type="text"
                  value={actionLabel}
                  onChange={(e) => setActionLabel(e.target.value)}
                  placeholder="Label (optional)"
                  className="min-h-[42px] rounded-2xl bg-[var(--md-surface-subtle)] px-3.5 text-xs text-[var(--md-text)] focus:outline-none"
                />
              </div>

              <NewFolderForm
                accounts={accounts}
                onCreate={onCreateFolder}
                onCreated={(path) => {
                  setServerFolder(path);
                  setTargetFolder('');
                }}
              />

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--md-text-secondary)]">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={markStarred}
                      onChange={(e) => setMarkStarred(e.target.checked)}
                    />
                    <span>Als wichtig markieren</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={markRead}
                      onChange={(e) => setMarkRead(e.target.checked)}
                    />
                    <span>Als gelesen markieren</span>
                  </label>
                </div>

                <button
                  type="submit"
                  className="min-h-[42px] inline-flex items-center gap-1.5 rounded-full bg-[var(--md-primary)] px-5 text-xs font-semibold text-[var(--md-on-primary)] hover:bg-[var(--md-primary-hover)] cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  Regel speichern
                </button>
              </div>
            </div>
          </form>

          {/* Existing rules list */}
          <div className="mt-6 pt-4 border-t border-[var(--md-outline)] divide-y divide-[var(--md-outline)]">
            {rules.map((rule) => {
              const enabled = rule.enabled ?? true;
              const target = rule.actions?.smartCategory
                ? SMART_CATEGORY_LABELS[rule.actions.smartCategory]
                : rule.targetCategory === 'relevant'
                  ? 'Relevant'
                  : 'Sonstiges';
              const condSummary =
                rule.conditions && rule.conditions.length > 0
                  ? rule.conditions
                      .map((c) =>
                        BOOLEAN_FIELDS.has(c.field)
                          ? FIELD_LABELS[c.field]
                          : `${FIELD_LABELS[c.field]} „${c.value}“`
                      )
                      .join(rule.matchMode === 'any' ? ' ODER ' : ' UND ')
                  : `${rule.matchType}: ${rule.pattern}`;

              return (
                <div key={rule.id} className="py-3.5 flex items-center justify-between gap-3">
                  <div className={`min-w-0 ${enabled ? '' : 'opacity-50'}`}>
                    <div className="text-sm font-medium text-[var(--md-text)] truncate">
                      {rule.name || rule.pattern}
                    </div>
                    <div className="mt-0.5 text-xs text-[var(--md-text-muted)] flex flex-wrap items-center gap-1.5">
                      <span>{condSummary}</span>
                      <span aria-hidden="true">→</span>
                      <span className="font-medium text-[var(--md-primary)]">{target}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{rule.hitCount} Treffer</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={enabled}
                      onClick={() => onToggleRule(rule.id)}
                      className={`relative h-6 w-11 rounded-full transition-colors cursor-pointer ${
                        enabled ? 'bg-[var(--md-primary)]' : 'bg-[var(--md-surface-container-high)]'
                      }`}
                    >
                      <span
                        className={`block h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
                          enabled ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteRule(rule.id)}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-rose-50 hover:text-rose-700 dark:hover:bg-rose-950/50 dark:hover:text-rose-300 cursor-pointer"
                      aria-label="Regel löschen"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Managed VIP / Sender Dispositions */}
        <section className="rounded-3xl bg-[var(--md-surface)] p-5 sm:p-6 border border-[var(--md-outline)]">
          <h2 className="text-base font-semibold text-[var(--md-text)]">
            Verwaltete Absender & VIPs
          </h2>
          <div className="mt-3 divide-y divide-[var(--md-outline)]">
            {managedSenders.length === 0 ? (
              <p className="py-4 text-xs text-[var(--md-text-muted)]">
                Noch keine dauerhaften Absender-Einstellungen. Nutze das ⋮-Menü an einer Mail, um VIPs, Newsletter oder blockierte Absender festzulegen.
              </p>
            ) : (
              managedSenders.map((p) => (
                <div key={p.email} className="py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[var(--md-text)] truncate">
                      {p.displayName}
                    </div>
                    <div className="text-xs text-[var(--md-text-muted)] truncate">
                      {p.email} · {p.repliedCount}× beantwortet · {p.archivedCount}× archiviert
                    </div>
                  </div>
                  <select
                    value={p.disposition}
                    onChange={(e) =>
                      onUpdateSenderDisposition(
                        p.email,
                        p.displayName,
                        e.target.value as SenderDisposition
                      )
                    }
                    className="min-h-[36px] rounded-full bg-[var(--md-surface-subtle)] px-3 text-xs font-medium text-[var(--md-text)] cursor-pointer"
                  >
                    <option value="default" className="bg-[var(--md-surface)]">Automatisch</option>
                    <option value="vip" className="bg-[var(--md-surface)]">VIP / Priorität</option>
                    <option value="relevant" className="bg-[var(--md-surface)]">Relevant</option>
                    <option value="newsletter" className="bg-[var(--md-surface)]">Newsletter</option>
                    <option value="notifications" className="bg-[var(--md-surface)]">Benachrichtigungen</option>
                    <option value="other" className="bg-[var(--md-surface)]">Sonstiges</option>
                    <option value="archive" className="bg-[var(--md-surface)]">Archivieren</option>
                    <option value="blocked" className="bg-[var(--md-surface)]">Blockiert (Spam)</option>
                  </select>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Live 3-axis test classifier */}
        <section className="rounded-3xl bg-[var(--md-surface)] p-5 sm:p-6 border border-[var(--md-outline)]">
          <h2 className="text-base font-semibold text-[var(--md-text)]">Sortier-Test (3-Achsen-Bewertung)</h2>
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              value={testSender}
              onChange={(e) => setTestSender(e.target.value)}
              placeholder="Absender-E-Mail"
              className="min-h-[42px] rounded-2xl bg-[var(--md-surface-subtle)] px-4 text-sm text-[var(--md-text)] focus:outline-none"
            />
            <input
              type="text"
              value={testSubject}
              onChange={(e) => setTestSubject(e.target.value)}
              placeholder="Betreff"
              className="min-h-[42px] rounded-2xl bg-[var(--md-surface-subtle)] px-4 text-sm text-[var(--md-text)] focus:outline-none"
            />
          </div>
          <textarea
            rows={2}
            value={testBody}
            onChange={(e) => setTestBody(e.target.value)}
            placeholder="Kurzer Nachrichtentext…"
            className="mt-3 w-full rounded-2xl bg-[var(--md-surface-subtle)] px-4 py-3 text-sm text-[var(--md-text)] focus:outline-none"
          />

          <div className="mt-4 rounded-2xl bg-[var(--md-surface-subtle)] px-4 py-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div>
              <div className="text-[var(--md-text-muted)]">Kategorie</div>
              <div className="text-sm font-semibold text-[var(--md-text)]">
                {SMART_CATEGORY_LABELS[testResult.smartCategory]} ({testResult.reason})
              </div>
            </div>
            <div className="flex items-center gap-4 tabular-nums text-[var(--md-text-secondary)]">
              <span>Wichtigkeit: <strong className="text-[var(--md-text)]">{testResult.importance}</strong></span>
              <span>Dringlichkeit: <strong className="text-[var(--md-text)]">{testResult.urgency}</strong></span>
              <span>Antwort: <strong className="text-[var(--md-text)]">{testResult.needsReply ? 'Ja' : 'Nein'}</strong></span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
