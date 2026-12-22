import React, {useEffect, useRef, useState} from 'react';
import {AlertTriangle, FileText, Paperclip, Save, Send, X} from 'lucide-react';
import {
  ContactSuggestion,
  formatBytesLabel,
  MAX_OUTGOING_ATTACHMENTS,
  MAX_SINGLE_ATTACHMENT_BYTES,
  OutgoingAttachmentItem,
  sanitizeAttachmentFilename,
  validateOutgoingAttachmentLimits,
} from '../lib/mailCompose';
import {
  DEFAULT_MAIL_TEMPLATES,
  detectMissingAttachmentMention,
  parseRecipientList,
} from '../lib/mailFeatures';
import {stripControlChars, validateEmailAddress} from '../lib/security';
import {MailAccount, MailTemplate} from '../types/mail';
import {ContactAutocompleteInput} from './ContactAutocompleteInput';

export interface ComposeDraft {
  accountId: string;
  to: string;
  cc: string;
  bcc?: string;
  subject: string;
  body: string;
  includeSignature?: boolean;
  draftId?: string;
  attachments?: OutgoingAttachmentItem[];
}

interface ComposeModalProps {
  open: boolean;
  accounts: MailAccount[];
  templates?: MailTemplate[];
  contacts?: ContactSuggestion[];
  initialDraft: ComposeDraft;
  onClose: () => void;
  onSend: (draft: ComposeDraft) => void;
  onSaveDraft: (draft: ComposeDraft) => void;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Datei konnte nicht gelesen werden.'));
    reader.readAsDataURL(file);
  });
}

export const ComposeModal: React.FC<ComposeModalProps> = ({
  open,
  accounts,
  templates,
  contacts = [],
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
  const [attachments, setAttachments] = useState<OutgoingAttachmentItem[]>(
    initialDraft.attachments || []
  );
  const [showTemplates, setShowTemplates] = useState(false);
  const [attachmentWarning, setAttachmentWarning] = useState<string | null>(null);
  const [error, setError] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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
      setAttachments(initialDraft.attachments || []);
      setShowTemplates(false);
      setAttachmentWarning(null);
      setError('');
    }
  }, [open, initialDraft, accounts]);

  if (!open) return null;

  const activeAccount = accounts.find((a) => a.id === accountId) ?? accounts[0];
  const availableTemplates =
    templates && templates.length > 0 ? templates : DEFAULT_MAIL_TEMPLATES;

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    setError('');
    const nextList = [...attachments];
    for (const file of files) {
      const limitErr = validateOutgoingAttachmentLimits(nextList, file.size);
      if (limitErr) {
        setError(limitErr);
        break;
      }
      try {
        const contentBase64 = await readFileAsBase64(file);
        nextList.push({
          id: `out-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: sanitizeAttachmentFilename(file.name),
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          contentBase64,
        });
      } catch {
        setError(`„${file.name}“ konnte nicht gelesen werden.`);
      }
    }
    setAttachments(nextList);
    if (nextList.length > 0 && attachmentWarning) {
      setAttachmentWarning(null);
    }
  };

  const handleRemoveAttachment = (id: string) => {
    setAttachments((prev) => prev.filter((item) => item.id !== id));
  };

  const validateAndBuild = (): ComposeDraft | null => {
    const toCheck = validateEmailAddress(to);
    if (!toCheck.valid) {
      setError(toCheck.error || 'Bitte gib eine gültige Empfänger-Adresse ein.');
      return null;
    }
    let cleanCc = '';
    if (cc.trim()) {
      const ccCheck = parseRecipientList(cc);
      if (!ccCheck.valid) {
        setError(
          ccCheck.invalidAddress
            ? `Ungültige Kopie-Adresse (Cc): ${ccCheck.invalidAddress}`
            : 'Bitte gib gültige Kopie-Adressen (Cc) ein.'
        );
        return null;
      }
      cleanCc = ccCheck.addresses.join(', ');
    }
    let cleanBcc = '';
    if (bcc.trim()) {
      const bccCheck = parseRecipientList(bcc);
      if (!bccCheck.valid) {
        setError(
          bccCheck.invalidAddress
            ? `Ungültige Blindkopie-Adresse (Bcc): ${bccCheck.invalidAddress}`
            : 'Bitte gib gültige Blindkopie-Adressen (Bcc) ein.'
        );
        return null;
      }
      cleanBcc = bccCheck.addresses.join(', ');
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
      attachments: attachments.length > 0 ? attachments : undefined,
    };
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const draft = validateAndBuild();
    if (!draft) return;

    const mentionedPhrase =
      attachments.length === 0
        ? detectMissingAttachmentMention(draft.subject, draft.body)
        : null;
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
      attachments: attachments.length > 0 ? attachments : undefined,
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

  const totalAttachmentBytes = attachments.reduce((sum, a) => sum + a.sizeBytes, 0);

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
            <ContactAutocompleteInput
              id="compose-to"
              value={to}
              contacts={contacts}
              autoFocus
              placeholder="name@beispiel.de"
              onChange={(val) => {
                setTo(val);
                if (error) setError('');
              }}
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
              <ContactAutocompleteInput
                id="compose-cc"
                value={cc}
                contacts={contacts}
                placeholder="weitere@beispiel.de, …"
                onChange={(val) => {
                  setCc(val);
                  if (error) setError('');
                }}
              />
            </div>
          )}

          {showBcc && (
            <div className="flex items-center gap-3 px-5 py-3 border-b border-[var(--md-outline)]">
              <label htmlFor="compose-bcc" className="w-12 text-xs font-medium text-[var(--md-text-muted)] shrink-0">
                Bcc
              </label>
              <ContactAutocompleteInput
                id="compose-bcc"
                value={bcc}
                contacts={contacts}
                placeholder="verdeckte@beispiel.de, …"
                onChange={(val) => {
                  setBcc(val);
                  if (error) setError('');
                }}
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

          {attachments.length > 0 && (
            <div className="mx-5 mb-4 flex flex-wrap gap-2">
              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="inline-flex items-center gap-2 rounded-full bg-[var(--md-surface-subtle)] border border-[var(--md-outline)] pl-3 pr-1.5 py-1 text-xs text-[var(--md-text)] max-w-full"
                >
                  <Paperclip className="h-3.5 w-3.5 text-[var(--md-primary)] shrink-0" />
                  <span className="truncate max-w-[180px] font-medium">{att.name}</span>
                  <span className="text-[11px] text-[var(--md-text-muted)] tabular-nums shrink-0">
                    {formatBytesLabel(att.sizeBytes)}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemoveAttachment(att.id)}
                    aria-label={`${att.name} entfernen`}
                    className="h-5 w-5 flex items-center justify-center rounded-full text-[var(--md-text-muted)] hover:bg-[var(--md-surface-container-high)] hover:text-[var(--md-text)] cursor-pointer shrink-0"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {activeAccount?.signature?.trim() && includeSignature && (
            <div className="mx-5 mb-4 rounded-2xl bg-[var(--md-surface-subtle)] px-3.5 py-2.5 text-xs text-[var(--md-text-muted)] whitespace-pre-line border border-[var(--md-outline)]">
              -- {'\n'}
              {activeAccount.signature.trim()}
            </div>
          )}
        </div>

        {/* Bottom bar */}
        <div className="px-5 py-2.5 border-t border-[var(--md-outline)] flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--md-text-muted)] bg-[var(--md-surface-subtle)]/50">
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              onChange={(e) => void handleFilesSelected(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={attachments.length >= MAX_OUTGOING_ATTACHMENTS}
              className="min-h-[34px] inline-flex items-center gap-1.5 rounded-full bg-[var(--md-surface)] border border-[var(--md-outline)] px-3 font-medium text-[var(--md-text)] hover:bg-[var(--md-surface-container-high)] disabled:opacity-45 cursor-pointer"
              title={`Max. ${MAX_OUTGOING_ATTACHMENTS} Dateien, je bis ${formatBytesLabel(MAX_SINGLE_ATTACHMENT_BYTES)}`}
            >
              <Paperclip className="h-3.5 w-3.5 text-[var(--md-primary)]" />
              <span>Datei anhängen</span>
            </button>
            {attachments.length > 0 && (
              <span className="tabular-nums text-[11px]">
                {attachments.length}/{MAX_OUTGOING_ATTACHMENTS} · {formatBytesLabel(totalAttachmentBytes)}
              </span>
            )}
          </div>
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
