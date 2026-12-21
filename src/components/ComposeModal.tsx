import React, {useEffect, useState} from 'react';
import {AlertTriangle, FileText, Paperclip, Save, Send, X} from 'lucide-react';
import {
  DEFAULT_MAIL_TEMPLATES,
  detectMissingAttachmentMention,
} from '../lib/mailFeatures';
import {stripControlChars, validateEmailAddress} from '../lib/security';
import {MailAccount, MailTemplate} from '../types/mail';

export interface ComposeDraft {
  accountId: string;
  to: string;
  cc: string;
  bcc?: string;
  subject: string;
  body: string;
  includeSignature?: boolean;
  draftId?: string;
}

interface ComposeModalProps {
  open: boolean;
  accounts: MailAccount[];
  templates?: MailTemplate[];
  initialDraft: ComposeDraft;
  onClose: () => void;
  onSend: (draft: ComposeDraft) => void;
  onSaveDraft: (draft: ComposeDraft) => void;
}

export const ComposeModal: React.FC<ComposeModalProps> = ({
  open,
  accounts,
  templates,
  initialDraft,
  onClose,
  onSend,
  onSaveDraft,
}) => {
  const [accountId, setAccountId] = useState(initialDraft.accountId);
  const [to, setTo] = useState(initialDraft.to);
  const [cc, setCc] = useState(initialDraft.cc);
  const [bcc, setBcc] = useState(initialDraft.bcc || '');
  const [showCc, setShowCc] = useState(!!initialDraft.cc);
  const [showBcc, setShowBcc] = useState(!!initialDraft.bcc);
  const [subject, setSubject] = useState(initialDraft.subject);
  const [body, setBody] = useState(initialDraft.body);
  const [includeSignature, setIncludeSignature] = useState(
    initialDraft.includeSignature !== false
  );
  const [showTemplates, setShowTemplates] = useState(false);
  const [attachmentWarning, setAttachmentWarning] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setAccountId(initialDraft.accountId || accounts[0]?.id || '');
      setTo(initialDraft.to);
      setCc(initialDraft.cc);
      setBcc(initialDraft.bcc || '');
      setShowCc(!!initialDraft.cc);
      setShowBcc(!!initialDraft.bcc);
      setSubject(initialDraft.subject);
      setBody(initialDraft.body);
      setIncludeSignature(initialDraft.includeSignature !== false);
      setShowTemplates(false);
      setAttachmentWarning(null);
      setError('');
    }
  }, [open, initialDraft, accounts]);

  if (!open) return null;

  const activeAccount = accounts.find((a) => a.id === accountId) ?? accounts[0];
  const availableTemplates =
    templates && templates.length > 0 ? templates : DEFAULT_MAIL_TEMPLATES;

  const validateAndBuild = (): ComposeDraft | null => {
    const toCheck = validateEmailAddress(to);
    if (!toCheck.valid) {
      setError(toCheck.error || 'Bitte gib eine gültige Empfänger-Adresse ein.');
      return null;
    }
    let cleanCc = '';
    if (cc.trim()) {
      const ccCheck = validateEmailAddress(cc);
      if (!ccCheck.valid) {
        setError('Bitte gib eine gültige Kopie-Adresse (Cc) ein.');
        return null;
      }
      cleanCc = ccCheck.value;
    }
    let cleanBcc = '';
    if (bcc.trim()) {
      const bccCheck = validateEmailAddress(bcc);
      if (!bccCheck.valid) {
        setError('Bitte gib eine gültige Blindkopie-Adresse (Bcc) ein.');
        return null;
      }
      cleanBcc = bccCheck.value;
    }
    const cleanSubject = stripControlChars(subject);
    if (!cleanSubject) {
      setError('Bitte gib einen Betreff ein.');
      return null;
    }
    return {
      accountId,
      to: toCheck.value,
      cc: cleanCc,
      bcc: cleanBcc || undefined,
      subject: cleanSubject,
      body,
      includeSignature,
      draftId: initialDraft.draftId,
    };
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const draft = validateAndBuild();
    if (!draft) return;

    const mentionedPhrase = detectMissingAttachmentMention(draft.subject, draft.body);
    if (mentionedPhrase && !attachmentWarning) {
      setAttachmentWarning(mentionedPhrase);
      return;
    }
    setAttachmentWarning(null);
    onSend(draft);
  };

  const handleForceSend = () => {
    const draft = validateAndBuild();
    if (!draft) return;
    setAttachmentWarning(null);
    onSend(draft);
  };

  const handleSave = () => {
    onSaveDraft({
      accountId,
      to: stripControlChars(to),
      cc: stripControlChars(cc),
      bcc: stripControlChars(bcc) || undefined,
      subject: stripControlChars(subject) || '(Ohne Betreff)',
      body,
      includeSignature,
      draftId: initialDraft.draftId,
    });
  };

  const handleInsertTemplate = (tpl: MailTemplate) => {
    setBody((prev) => {
      const trimmed = prev.trimEnd();
      return trimmed ? `${trimmed}\n\n${tpl.body}` : tpl.body;
    });
    setShowTemplates(false);
    setAttachmentWarning(null);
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
              onClick={() => setShowTemplates((s) => !s)}
              className={`min-h-[38px] px-3 inline-flex items-center gap-1.5 rounded-full text-xs font-medium cursor-pointer ${
                showTemplates
                  ? 'bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)]'
                  : 'text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)]'
              }`}
              title="Vorlage einfügen"
            >
              <FileText className="h-4 w-4" />
              <span className="hidden sm:inline">Vorlage</span>
            </button>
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
          {showTemplates && (
            <div className="px-5 py-3 border-b border-[var(--md-outline)] bg-[var(--md-surface-subtle)] space-y-2">
              <div className="text-xs font-medium text-[var(--md-text-muted)]">
                Textvorlage einfügen
              </div>
              <div className="flex flex-wrap gap-2">
                {availableTemplates.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => handleInsertTemplate(tpl)}
                    className="min-h-[34px] rounded-full bg-[var(--md-surface)] border border-[var(--md-outline)] px-3.5 text-xs font-medium text-[var(--md-text)] hover:bg-[var(--md-primary-container)] hover:text-[var(--md-on-primary-container)] cursor-pointer"
                  >
                    {tpl.title}
                  </button>
                ))}
              </div>
            </div>
          )}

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
            <div className="flex items-center gap-2 shrink-0">
              {!showCc && (
                <button
                  type="button"
                  onClick={() => setShowCc(true)}
                  className="text-xs font-medium text-[var(--md-text-muted)] hover:text-[var(--md-primary)] cursor-pointer"
                >
                  Cc
                </button>
              )}
              {!showBcc && (
                <button
                  type="button"
                  onClick={() => setShowBcc(true)}
                  className="text-xs font-medium text-[var(--md-text-muted)] hover:text-[var(--md-primary)] cursor-pointer"
                >
                  Bcc
                </button>
              )}
            </div>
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

          {showBcc && (
            <div className="flex items-center gap-3 px-5 py-3 border-b border-[var(--md-outline)]">
              <label htmlFor="compose-bcc" className="w-12 text-xs font-medium text-[var(--md-text-muted)] shrink-0">
                Bcc
              </label>
              <input
                id="compose-bcc"
                type="email"
                value={bcc}
                onChange={(e) => setBcc(e.target.value)}
                placeholder="verdeckte@beispiel.de"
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
                if (attachmentWarning) setAttachmentWarning(null);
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

          {attachmentWarning && (
            <div className="mx-5 mt-3 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
              <span className="inline-flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                Du erwähnst „{attachmentWarning}“, aber es ist kein Anhang beigefügt.
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAttachmentWarning(null)}
                  className="font-medium underline cursor-pointer"
                >
                  Bearbeiten
                </button>
                <button
                  type="button"
                  onClick={handleForceSend}
                  className="rounded-full bg-amber-600 text-white px-3 py-1 font-semibold hover:bg-amber-700 cursor-pointer"
                >
                  Trotzdem senden
                </button>
              </div>
            </div>
          )}

          <textarea
            value={body}
            onChange={(e) => {
              setBody(e.target.value);
              if (attachmentWarning) setAttachmentWarning(null);
            }}
            placeholder="Nachricht schreiben…"
            className="w-full min-h-[220px] sm:min-h-[240px] resize-none bg-transparent px-5 py-4 text-[15px] leading-relaxed text-[var(--md-text)] placeholder:text-[var(--md-text-muted)] focus:outline-none"
          />

          {activeAccount?.signature?.trim() && includeSignature && (
            <div className="mx-5 mb-4 rounded-2xl bg-[var(--md-surface-subtle)] px-3.5 py-2.5 text-xs text-[var(--md-text-muted)] whitespace-pre-line border border-[var(--md-outline)]">
              -- {'\n'}
              {activeAccount.signature.trim()}
            </div>
          )}
        </div>

        {/* Bottom bar */}
        <div className="px-5 py-2.5 border-t border-[var(--md-outline)] flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--md-text-muted)] bg-[var(--md-surface-subtle)]/50">
          <span className="inline-flex items-center gap-1.5">
            <Paperclip className="h-3.5 w-3.5" />
            Nur Text in dieser Version
          </span>
          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeSignature}
              onChange={(e) => setIncludeSignature(e.target.checked)}
              className="h-4 w-4 accent-[var(--md-primary)]"
            />
            <span>Signatur anhängen</span>
          </label>
        </div>
      </form>
    </div>
  );
};
