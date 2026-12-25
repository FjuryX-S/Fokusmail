/**
 * Konfigurationsbereich pro Konto für die E-Mail-Signatur und die automatische Abwesenheitsnotiz.
 */
import React, {useState} from 'react';
import {ChevronDown, Mail, Palmtree, RotateCcw} from 'lucide-react';
import {DEFAULT_VACATION_SETTINGS, isVacationActive} from '../lib/mailFeatures';
import type {MailAccount, VacationSettings} from '../types/mail';

interface AccountSignatureSettingsProps {
  account: MailAccount;
  onUpdateAccount: (patch: Partial<MailAccount>) => void;
}

export const AccountSignatureSettings: React.FC<AccountSignatureSettingsProps> = ({
  account,
  onUpdateAccount,
}) => {
  const [open, setOpen] = useState(false);

  const vacation: VacationSettings = {
    ...DEFAULT_VACATION_SETTINGS,
    ...(account.vacation ?? {}),
  };
  const vacationActiveNow = isVacationActive(vacation);
  const repliedCount = vacation.repliedSenders?.length ?? 0;

  const updateVacation = (patch: Partial<VacationSettings>) => {
    onUpdateAccount({
      vacation: {
        ...vacation,
        ...patch,
      },
    });
  };

  return (
    <div className="border-t border-[var(--md-outline)]">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full min-h-[48px] px-5 flex items-center justify-between gap-3 text-left cursor-pointer"
      >
        <span className="text-sm font-medium text-[var(--md-text)] flex items-center gap-2 min-w-0">
          <span className="truncate">Signatur, Antwort-an & Abwesenheitsnotiz</span>
          {vacationActiveNow && (
            <span className="shrink-0 rounded-full bg-amber-100 dark:bg-amber-950/60 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
              Abwesenheit aktiv
            </span>
          )}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[var(--md-text-muted)] transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div className="px-5 pb-5 space-y-5">
          {/* Signature */}
          <div className="space-y-1.5">
            <label
              htmlFor={`sig-${account.id}`}
              className="flex items-center gap-1.5 text-xs font-semibold text-[var(--md-text)]"
            >
              <Mail className="h-3.5 w-3.5 text-[var(--md-primary)]" />
              E-Mail-Signatur
            </label>
            <textarea
              id={`sig-${account.id}`}
              value={account.signature}
              onChange={(e) => onUpdateAccount({signature: e.target.value})}
              rows={3}
              placeholder="z. B. Viele Grüße\nMax Mustermann"
              className="w-full rounded-2xl bg-[var(--md-surface-subtle)] px-3.5 py-2.5 text-sm text-[var(--md-text)] placeholder:text-[var(--md-text-muted)] focus:outline-none"
            />
            <p className="text-[11px] text-[var(--md-text-muted)]">
              Wird mit Standard-Trenner („-- “) automatisch angehängt und kann beim Verfassen deaktiviert werden.
            </p>
          </div>

          {/* Reply-To */}
          <div className="space-y-1.5">
            <label
              htmlFor={`replyto-${account.id}`}
              className="block text-xs font-semibold text-[var(--md-text)]"
            >
              Abweichende Antwort-an-Adresse (Reply-To)
            </label>
            <input
              id={`replyto-${account.id}`}
              type="email"
              value={account.replyTo ?? ''}
              onChange={(e) => onUpdateAccount({replyTo: e.target.value.trim()})}
              placeholder={`Optional (Standard: ${account.email})`}
              className="w-full min-h-[42px] rounded-2xl bg-[var(--md-surface-subtle)] px-3.5 text-sm text-[var(--md-text)] placeholder:text-[var(--md-text-muted)] focus:outline-none"
            />
          </div>

          {/* Vacation / Out-of-Office */}
          <div className="rounded-2xl bg-[var(--md-surface-subtle)] p-4 border border-[var(--md-outline)] space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--md-text)]">
                  <Palmtree className="h-3.5 w-3.5 text-[var(--md-primary)]" />
                  Abwesenheitsnotiz (Urlaubsantwort)
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--md-text-muted)]">
                  Beantwortet neu eingehende Mails beim Abrufen automatisch einmal pro Absender (ohne Newsletter oder No-Reply-Adressen).
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={vacation.enabled}
                aria-label="Abwesenheitsnotiz aktivieren"
                onClick={() => updateVacation({enabled: !vacation.enabled})}
                className={`relative h-7 w-12 shrink-0 rounded-full transition-colors cursor-pointer ${
                  vacation.enabled ? 'bg-[var(--md-primary)]' : 'bg-[var(--md-surface-container-high)]'
                }`}
              >
                <span
                  className={`block h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${
                    vacation.enabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {vacation.enabled && (
              <div className="space-y-3 pt-2 border-t border-[var(--md-outline)]">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="block text-[11px] font-medium text-[var(--md-text-muted)]">
                    Startdatum (optional)
                    <input
                      type="date"
                      value={vacation.startDate}
                      onChange={(e) => updateVacation({startDate: e.target.value})}
                      className="mt-1 w-full min-h-[38px] rounded-xl bg-[var(--md-surface)] px-3 text-xs text-[var(--md-text)] focus:outline-none"
                    />
                  </label>
                  <label className="block text-[11px] font-medium text-[var(--md-text-muted)]">
                    Enddatum (optional)
                    <input
                      type="date"
                      value={vacation.endDate}
                      onChange={(e) => updateVacation({endDate: e.target.value})}
                      className="mt-1 w-full min-h-[38px] rounded-xl bg-[var(--md-surface)] px-3 text-xs text-[var(--md-text)] focus:outline-none"
                    />
                  </label>
                </div>

                <label className="block text-[11px] font-medium text-[var(--md-text-muted)]">
                  Betreff-Präfix
                  <input
                    type="text"
                    value={vacation.subject}
                    onChange={(e) => updateVacation({subject: e.target.value})}
                    placeholder="Abwesenheitsnotiz"
                    className="mt-1 w-full min-h-[38px] rounded-xl bg-[var(--md-surface)] px-3 text-xs text-[var(--md-text)] focus:outline-none"
                  />
                </label>

                <label className="block text-[11px] font-medium text-[var(--md-text-muted)]">
                  Nachrichtentext
                  <textarea
                    value={vacation.body}
                    onChange={(e) => updateVacation({body: e.target.value})}
                    rows={3}
                    className="mt-1 w-full rounded-xl bg-[var(--md-surface)] px-3 py-2 text-xs text-[var(--md-text)] focus:outline-none"
                  />
                </label>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <label className="inline-flex items-center gap-2 text-[var(--md-text-secondary)] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={Boolean(vacation.onlyKnownContacts)}
                      onChange={(e) => updateVacation({onlyKnownContacts: e.target.checked})}
                      className="h-4 w-4 accent-[var(--md-primary)]"
                    />
                    Nur an bekannte Absender antworten
                  </label>
                  {repliedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => updateVacation({repliedSenders: []})}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--md-primary)] hover:underline cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Liste zurücksetzen ({repliedCount})
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
