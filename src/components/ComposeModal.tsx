import React, {useEffect, useState} from 'react';
import {Paperclip, Save, Send, X} from 'lucide-react';
import {stripControlChars, validateEmailAddress} from '../lib/security';
import {MailAccount} from '../types/mail';

export interface ComposeDraft {
  accountId: string;
  to: string;
  cc: string;
  subject: string;
  body: string;
  draftId?: string;
}

interface ComposeModalProps {
  open: boolean;
  accounts: MailAccount[];
  initialDraft: ComposeDraft;
  onClose: () => void;
  onSend: (draft: ComposeDraft) => void;
  onSaveDraft: (draft: ComposeDraft) => void;
}

export const ComposeModal: React.FC<ComposeModalProps> = ({
  open,
  accounts,
  initialDraft,
  onClose,
  onSend,
  onSaveDraft,
}) => {
  const [accountId, setAccountId] = useState(initialDraft.accountId);
  const [to, setTo] = useState(initialDraft.to);
  const [cc, setCc] = useState(initialDraft.cc);
  const [showCc, setShowCc] = useState(!!initialDraft.cc);
  const [subject, setSubject] = useState(initialDraft.subject);
  const [body, setBody] = useState(initialDraft.body);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setAccountId(initialDraft.accountId || accounts[0]?.id || '');
      setTo(initialDraft.to);
      setCc(initialDraft.cc);
      setShowCc(!!initialDraft.cc);
      setSubject(initialDraft.subject);
      setBody(initialDraft.body);
      setError('');
    }
  }, [open, initialDraft, accounts]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const toCheck = validateEmailAddress(to);
    if (!toCheck.valid) {
      setError(toCheck.error || 'Bitte gib eine gültige Empfänger-Adresse ein.');
      return;
    }
    let cleanCc = '';
    if (cc.trim()) {
      const ccCheck = validateEmailAddress(cc);
      if (!ccCheck.valid) {
        setError('Bitte gib eine gültige Kopie-Adresse (Cc) ein.');
        return;
      }
      cleanCc = ccCheck.value;
    }
    const cleanSubject = stripControlChars(subject);
    if (!cleanSubject) {
      setError('Bitte gib einen Betreff ein.');
      return;
    }
    onSend({
      accountId,
      to: toCheck.value,
      cc: cleanCc,
      subject: cleanSubject,
      body,
      draftId: initialDraft.draftId,
    });
  };

  const handleSave = () => {
    onSaveDraft({
      accountId,
      to: stripControlChars(to),
      cc: stripControlChars(cc),
      subject: stripControlChars(subject) || '(Ohne Betreff)',
      body,
      draftId: initialDraft.draftId,
    });
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/45 pt-[env(safe-area-inset-top)] sm:p-6"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="flex flex-col w-full h-full sm:h-auto sm:max-h-[88dvh] sm:max-w-2xl bg-[var(--md-surface)] sm:rounded-3xl shadow-2xl border border-[var(--md-outline)] overflow-hidden pb-[env(safe-area-inset-bottom)] anim-slide-up sm:anim-scale-in"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-4 sm:px-5 h-14 border-b border-[var(--md-outline)] shrink-0">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
              aria-label="Schließen"
            >
              <X className="h-5 w-5" />
            </button>
            <h2 className="text-base font-semibold text-[var(--md-text)]">Neue Nachricht</h2>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleSave}
              className="min-h-[38px] px-3 inline-flex items-center gap-1.5 rounded-full text-xs font-medium text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
              title="Als Entwurf speichern"
            >
              <Save className="h-4 w-4" />
              <span className="hidden sm:inline">Entwurf</span>
            </button>
            <button
              type="submit"
              className="min-h-[38px] px-4 inline-flex items-center gap-1.5 rounded-full bg-[var(--md-primary)] text-xs font-medium text-[var(--md-on-primary)] hover:bg-[var(--md-primary-hover)] active:scale-[0.98] transition cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" />
              Senden
            </button>
          </div>
        </div>

        {/* Fields */}
        <div className="flex-1 overflow-y-auto mail-scroll">
          <div className="flex items-center gap-3 px-5 py-3 border-b border-[var(--md-outline)]">
            <label htmlFor="compose-from" className="w-12 text-xs font-medium text-[var(--md-text-muted)] shrink-0">
              Von
            </label>
            <select
              id="compose-from"
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              className="flex-1 bg-transparent text-sm text-[var(--md-text)] focus:outline-none cursor-pointer"
            >
              {accounts.map((acc) => (
                <option
                  key={acc.id}
                  value={acc.id}
                  className="bg-[var(--md-surface)] text-[var(--md-text)]"
                >
                  {acc.displayName} ({acc.email})
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-3 px-5 py-3 border-b border-[var(--md-outline)]">
            <label htmlFor="compose-to" className="w-12 text-xs font-medium text-[var(--md-text-muted)] shrink-0">
              An
            </label>
            <input
              id="compose-to"
              type="email"
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
                if (error) setError('');
              }}
              placeholder="name@beispiel.de"
              className="flex-1 bg-transparent text-sm text-[var(--md-text)] placeholder:text-[var(--md-text-muted)] focus:outline-none"
              autoFocus
            />
            {!showCc && (
              <button
                type="button"
                onClick={() => setShowCc(true)}
                className="text-xs font-medium text-[var(--md-text-muted)] hover:text-[var(--md-primary)] cursor-pointer"
              >
                Kopie
              </button>
            )}
          </div>

          {showCc && (
            <div className="flex items-center gap-3 px-5 py-3 border-b border-[var(--md-outline)]">
              <label htmlFor="compose-cc" className="w-12 text-xs font-medium text-[var(--md-text-muted)] shrink-0">
                Cc
              </label>
              <input
                id="compose-cc"
                type="email"
                value={cc}
                onChange={(e) => setCc(e.target.value)}
                placeholder="weitere@beispiel.de"
                className="flex-1 bg-transparent text-sm text-[var(--md-text)] placeholder:text-[var(--md-text-muted)] focus:outline-none"
              />
            </div>
          )}

          <div className="flex items-center gap-3 px-5 py-3 border-b border-[var(--md-outline)]">
            <label htmlFor="compose-subject" className="w-12 text-xs font-medium text-[var(--md-text-muted)] shrink-0">
              Betreff
            </label>
            <input
              id="compose-subject"
              type="text"
              value={subject}
              onChange={(e) => {
                setSubject(e.target.value);
                if (error) setError('');
              }}
              placeholder="Worum geht es?"
              className="flex-1 bg-transparent text-sm font-medium text-[var(--md-text)] placeholder:text-[var(--md-text-muted)] placeholder:font-normal focus:outline-none"
            />
          </div>

          {error && (
            <div className="mx-5 mt-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2 text-xs font-medium text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Nachricht schreiben…"
            className="w-full min-h-[240px] sm:min-h-[260px] resize-none bg-transparent px-5 py-4 text-[15px] leading-relaxed text-[var(--md-text)] placeholder:text-[var(--md-text-muted)] focus:outline-none"
          />
        </div>

        {/* Bottom hint */}
        <div className="px-5 py-2.5 border-t border-[var(--md-outline)] flex items-center justify-between text-xs text-[var(--md-text-muted)] bg-[var(--md-surface-subtle)]/50">
          <span className="inline-flex items-center gap-1.5">
            <Paperclip className="h-3.5 w-3.5" />
            Nur Text in dieser lokalen Vorschau
          </span>
          <span>Signatur wird automatisch angehängt</span>
        </div>
      </form>
    </div>
  );
};
