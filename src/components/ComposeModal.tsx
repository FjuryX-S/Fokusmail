/**
 * Editor-Dialog zum Verfassen, Antworten und Weiterleiten von E-Mails inkl. HTML-Formatierung,
 * Vorlagen, Alias-Auswahl, Anhängen, Auto-Entwurf, fehlender-Anhang-Warnung und Sende-Verzögerung.
 */
import React, {useLayoutEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  Bold,
  ChevronDown,
  ChevronUp,
  Clock,
  FileText,
  Italic,
  Link2,
  List,
  ListOrdered,
  Paperclip,
  Quote,
  Save,
  Send,
  Underline,
  X,
} from 'lucide-react';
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
import {htmlToPlainText, sanitizeOutgoingHtml} from '../lib/mailStandards';
import {stripControlChars, validateEmailAddress} from '../lib/security';
import {MailAccount, MailTemplate} from '../types/mail';
import {ContactAutocompleteInput} from './ContactAutocompleteInput';

export interface ComposeDraft {
  accountId: string;
  aliasId?: string;
  fromEmailOverride?: string;
  fromNameOverride?: string;
  to: string;
  cc: string;
  bcc?: string;
  subject: string;
  body: string;
  bodyHtml?: string;
  quotedText?: string;
  inReplyTo?: string;
  references?: string[];
  includeSignature?: boolean;
  draftId?: string;
  attachments?: OutgoingAttachmentItem[];
  scheduledFor?: string;
  showCc?: boolean;
  showBcc?: boolean;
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
  onDraftChange: (draft: ComposeDraft) => void;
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

// Opening a new session mounts a fresh editor. Account refreshes do not reset it.
export const ComposeModal: React.FC<ComposeModalProps> = (props) =>
  props.open ? <ComposeEditor {...props} /> : null;

const ComposeEditor: React.FC<ComposeModalProps> = ({
  accounts,
  templates,
  contacts = [],
  initialDraft,
  onClose,
  onSend,
  onSaveDraft,
  onDraftChange,
}) => {
  const [accountId, setAccountId] = useState(initialDraft.accountId || accounts[0]?.id || '');
  const [aliasId, setAliasId] = useState(initialDraft.aliasId || '');
  const [to, setTo] = useState(initialDraft.to);
  const [cc, setCc] = useState(initialDraft.cc);
  const [bcc, setBcc] = useState(initialDraft.bcc || '');
  const [showCc, setShowCc] = useState(initialDraft.showCc ?? !!initialDraft.cc);
  const [showBcc, setShowBcc] = useState(initialDraft.showBcc ?? !!initialDraft.bcc);
  const [subject, setSubject] = useState(initialDraft.subject);
  const [body, setBody] = useState(initialDraft.body);
  const [richMode, setRichMode] = useState(Boolean(initialDraft.bodyHtml));
  const [richHtml, setRichHtml] = useState(initialDraft.bodyHtml || '');
  const [showQuoted, setShowQuoted] = useState(false);
  const [showScheduleMenu, setShowScheduleMenu] = useState(false);
  const [customScheduleDate, setCustomScheduleDate] = useState('');
  const [showLinkInput, setShowLinkInput] = useState(false);
  const [linkUrlInput, setLinkUrlInput] = useState('');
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
  const richEditorRef = useRef<HTMLDivElement | null>(null);

  const identityOptions = useMemo(() => {
    const opts: Array<{
      value: string;
      accountId: string;
      aliasId?: string;
      email: string;
      displayName: string;
      signature: string;
      label: string;
    }> = [];
    for (const acc of accounts) {
      opts.push({
        value: `${acc.id}::primary`,
        accountId: acc.id,
        email: acc.email,
        displayName: acc.displayName,
        signature: acc.signature,
        label: `${acc.displayName} (${acc.email})`,
      });
      for (const al of acc.aliases || []) {
        opts.push({
          value: `${acc.id}::${al.id}`,
          accountId: acc.id,
          aliasId: al.id,
          email: al.email,
          displayName: al.displayName || acc.displayName,
          signature: al.signature ?? acc.signature,
          label: `${al.displayName || acc.displayName} <${al.email}> · Alias`,
        });
      }
    }
    return opts;
  }, [accounts]);

  // Hydrate the contentEditable only on mount or entering rich mode.
  useLayoutEffect(() => {
    if (!richMode || !richEditorRef.current) return;
    richEditorRef.current.innerHTML = richHtml ? sanitizeOutgoingHtml(richHtml) : body
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');
  }, [richMode]);

  const activeAccount = accounts.find((a) => a.id === accountId) ?? accounts[0];
  const activeAlias = (activeAccount?.aliases || []).find((a) => a.id === aliasId);
  const activeSignature = activeAlias?.signature ?? activeAccount?.signature ?? '';
  const selectedIdentityValue = activeAlias
    ? `${activeAccount?.id || accountId}::${activeAlias.id}`
    : `${activeAccount?.id || accountId}::primary`;
  const availableTemplates =
    templates && templates.length > 0 ? templates : DEFAULT_MAIL_TEMPLATES;

  // Store the editable state without validating incomplete addresses or merging quotes.
  useLayoutEffect(() => {
    const html = richMode && richEditorRef.current
      ? sanitizeOutgoingHtml(richEditorRef.current.innerHTML) : undefined;
    onDraftChange({
      ...initialDraft, accountId, aliasId: aliasId || undefined,
      fromEmailOverride: activeAlias?.email, fromNameOverride: activeAlias?.displayName,
      to, cc, bcc, subject, body: html !== undefined ? htmlToPlainText(html) : body,
      bodyHtml: richMode ? (html || '<br>') : undefined,
      includeSignature, attachments, showCc, showBcc,
    });
  }, [initialDraft, accountId, aliasId, to, cc, bcc, subject, body, richMode, richHtml,
    includeSignature, attachments, showCc, showBcc, onDraftChange]);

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

  const getCurrentBodyAndHtml = (): {plain: string; html?: string} => {
    if (richMode && richEditorRef.current) {
      const sanitized = sanitizeOutgoingHtml(richEditorRef.current.innerHTML);
      const plain = htmlToPlainText(sanitized);
      return {plain, html: sanitized || undefined};
    }
    return {plain: body, html: undefined};
  };

  const mergeWithQuote = (plain: string, html?: string): {plain: string; html?: string} => {
    const q = (initialDraft.quotedText || '').trim();
    if (!q) return {plain, html};
    const mergedPlain = plain.trimEnd() ? `${plain.trimEnd()}\n\n${q}` : q;
    if (!html) return {plain: mergedPlain};
    const escapedQuote = q
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\n/g, '<br>');
    return {
      plain: mergedPlain,
      html: `${html}<br><br><blockquote style="margin:8px 0;padding-left:12px;border-left:2px solid #cbd5e1;color:#475569;">${escapedQuote}</blockquote>`,
    };
  };

  const validateAndBuild = (scheduledFor?: string): ComposeDraft | null => {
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
    const content = getCurrentBodyAndHtml();
    const merged = mergeWithQuote(content.plain, content.html);
    return {
      accountId,
      aliasId: activeAlias?.id,
      fromEmailOverride: activeAlias?.email,
      fromNameOverride: activeAlias?.displayName,
      to: toCheck.value,
      cc: cleanCc,
      bcc: cleanBcc || undefined,
      subject: cleanSubject,
      body: merged.plain,
      bodyHtml: merged.html,
      inReplyTo: initialDraft.inReplyTo,
      references: initialDraft.references,
      includeSignature,
      draftId: initialDraft.draftId,
      attachments: attachments.length > 0 ? attachments : undefined,
      scheduledFor,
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

  const handleScheduleSend = (isoUntil: string) => {
    const draft = validateAndBuild(isoUntil);
    if (!draft) return;
    setShowScheduleMenu(false);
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
    const content = getCurrentBodyAndHtml();
    onSaveDraft({
      accountId,
      aliasId: activeAlias?.id,
      fromEmailOverride: activeAlias?.email,
      fromNameOverride: activeAlias?.displayName,
      to: stripControlChars(to),
      cc: stripControlChars(cc),
      bcc: stripControlChars(bcc) || undefined,
      subject: stripControlChars(subject) || '(Ohne Betreff)',
      body: content.plain,
      bodyHtml: content.html,
      quotedText: initialDraft.quotedText,
      inReplyTo: initialDraft.inReplyTo,
      references: initialDraft.references,
      includeSignature,
      draftId: initialDraft.draftId,
      attachments: attachments.length > 0 ? attachments : undefined,
    });
  };

  const handleInsertTemplate = (tpl: MailTemplate) => {
    if (richMode && richEditorRef.current) {
      const escaped = tpl.body
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\n/g, '<br>');
      richEditorRef.current.innerHTML = richEditorRef.current.innerHTML.trim()
        ? `${richEditorRef.current.innerHTML}<br><br>${escaped}`
        : escaped;
      setBody(htmlToPlainText(richEditorRef.current.innerHTML));
      setRichHtml(richEditorRef.current.innerHTML);
    } else {
      setBody((prev) => {
        const trimmed = prev.trimEnd();
        return trimmed ? `${trimmed}\n\n${tpl.body}` : tpl.body;
      });
    }
    setShowTemplates(false);
    setAttachmentWarning(null);
  };

  const applyFormat = (cmd: string, value?: string) => {
    const el = richEditorRef.current;
    if (!el) return;
    el.focus();
    document.execCommand(cmd, false, value);
    setBody(htmlToPlainText(el.innerHTML));
    setRichHtml(el.innerHTML);
  };

  const handleInsertLink = () => {
    const raw = linkUrlInput.trim();
    if (/[\r\n\0]/.test(raw) || !/^https?:\/\/|^mailto:/i.test(raw)) {
      setError('Bitte gib eine gültige URL (https://… oder mailto:…) ein.');
      return;
    }
    applyFormat('createLink', raw);
    setLinkUrlInput('');
    setShowLinkInput(false);
  };

  const toggleEditorMode = () => {
    if (richMode) {
      if (richEditorRef.current) {
        setBody(htmlToPlainText(richEditorRef.current.innerHTML));
      }
      setRichHtml('');
      setRichMode(false);
    } else {
      setRichMode(true);
    }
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
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowScheduleMenu((v) => !v)}
                className="min-h-[38px] min-w-[38px] px-2.5 inline-flex items-center justify-center gap-1 rounded-full text-xs font-medium text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
                title="Später senden"
                aria-label="Später senden"
              >
                <Clock className="h-4 w-4" />
              </button>
              {showScheduleMenu && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setShowScheduleMenu(false)} />
                  <div className="absolute right-0 mt-2 z-40 w-64 rounded-2xl bg-[var(--md-surface)] border border-[var(--md-outline-strong)] shadow-xl p-2 space-y-1 anim-scale-in">
                    <div className="px-2.5 py-1 text-[11px] font-semibold text-[var(--md-text-muted)]">
                      Zeitgesteuert senden
                    </div>
                    {[
                      {
                        label: 'In 1 Stunde',
                        iso: new Date(Date.now() + 3_600_000).toISOString(),
                      },
                      {
                        label: 'Morgen früh (08:00)',
                        iso: (() => {
                          const d = new Date();
                          d.setDate(d.getDate() + 1);
                          d.setHours(8, 0, 0, 0);
                          return d.toISOString();
                        })(),
                      },
                      {
                        label: 'Montag früh (08:00)',
                        iso: (() => {
                          const d = new Date();
                          const delta = ((8 - d.getDay()) % 7) || 7;
                          d.setDate(d.getDate() + delta);
                          d.setHours(8, 0, 0, 0);
                          return d.toISOString();
                        })(),
                      },
                    ].map((opt) => (
                      <button
                        key={opt.label}
                        type="button"
                        onClick={() => handleScheduleSend(opt.iso)}
                        className="w-full text-left px-3 py-2 rounded-xl text-xs font-medium text-[var(--md-text)] hover:bg-[var(--md-surface-subtle)] cursor-pointer"
                      >
                        {opt.label}
                      </button>
                    ))}
                    <div className="pt-1.5 mt-1 border-t border-[var(--md-outline)] px-2 space-y-1.5">
                      <input
                        type="datetime-local"
                        value={customScheduleDate}
                        onChange={(e) => setCustomScheduleDate(e.target.value)}
                        className="w-full rounded-xl bg-[var(--md-surface-subtle)] px-2.5 py-1.5 text-xs text-[var(--md-text)]"
                      />
                      {customScheduleDate && (
                        <button
                          type="button"
                          onClick={() => {
                            const parsed = new Date(customScheduleDate);
                            if (!Number.isNaN(parsed.getTime())) {
                              handleScheduleSend(parsed.toISOString());
                            }
                          }}
                          className="w-full rounded-full bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] py-1.5 text-xs font-semibold cursor-pointer"
                        >
                          Termin übernehmen
                        </button>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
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
              value={selectedIdentityValue}
              onChange={(e) => {
                const picked = identityOptions.find((o) => o.value === e.target.value);
                if (picked) {
                  setAccountId(picked.accountId);
                  setAliasId(picked.aliasId || '');
                }
              }}
              className="flex-1 bg-transparent text-sm text-[var(--md-text)] focus:outline-none cursor-pointer"
            >
              {identityOptions.map((opt) => (
                <option
                  key={opt.value}
                  value={opt.value}
                  className="bg-[var(--md-surface)] text-[var(--md-text)]"
                >
                  {opt.label}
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

          {richMode && (
            <div className="px-4 py-2 border-b border-[var(--md-outline)] bg-[var(--md-surface-subtle)]/60 space-y-2">
              <div className="flex flex-wrap items-center gap-1">
                {[
                  {label: 'Fett', Icon: Bold, cmd: 'bold'},
                  {label: 'Kursiv', Icon: Italic, cmd: 'italic'},
                  {label: 'Unterstrichen', Icon: Underline, cmd: 'underline'},
                  {label: 'Aufzählung', Icon: List, cmd: 'insertUnorderedList'},
                  {label: 'Nummerierung', Icon: ListOrdered, cmd: 'insertOrderedList'},
                  {label: 'Zitat', Icon: Quote, cmd: 'formatBlock', val: 'blockquote'},
                ].map(({label, Icon, cmd, val}) => (
                  <button
                    key={label}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      applyFormat(cmd, val);
                    }}
                    title={label}
                    aria-label={label}
                    className="h-8 w-8 flex items-center justify-center rounded-lg text-[var(--md-text-secondary)] hover:bg-[var(--md-surface)] hover:text-[var(--md-primary)] cursor-pointer"
                  >
                    <Icon className="h-4 w-4" />
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setShowLinkInput((v) => !v)}
                  title="Link einfügen"
                  aria-label="Link einfügen"
                  className="h-8 w-8 flex items-center justify-center rounded-lg text-[var(--md-text-secondary)] hover:bg-[var(--md-surface)] hover:text-[var(--md-primary)] cursor-pointer"
                >
                  <Link2 className="h-4 w-4" />
                </button>
              </div>
              {showLinkInput && (
                <div className="flex items-center gap-2">
                  <input
                    type="url"
                    value={linkUrlInput}
                    onChange={(e) => setLinkUrlInput(e.target.value)}
                    placeholder="https://beispiel.de"
                    className="flex-1 min-h-[34px] rounded-xl bg-[var(--md-surface)] border border-[var(--md-outline)] px-3 text-xs text-[var(--md-text)] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleInsertLink}
                    className="min-h-[34px] rounded-full bg-[var(--md-primary)] text-[var(--md-on-primary)] px-3 text-xs font-medium cursor-pointer"
                  >
                    Einfügen
                  </button>
                </div>
              )}
            </div>
          )}

          {richMode ? (
            <div
              ref={richEditorRef}
              contentEditable
              suppressContentEditableWarning
              onInput={() => {
                if (richEditorRef.current) {
                  setBody(htmlToPlainText(richEditorRef.current.innerHTML));
                  setRichHtml(richEditorRef.current.innerHTML);
                }
                if (attachmentWarning) setAttachmentWarning(null);
              }}
              aria-label="Nachricht formatiert schreiben"
              className="w-full min-h-[220px] sm:min-h-[240px] bg-transparent px-5 py-4 text-[15px] leading-relaxed text-[var(--md-text)] focus:outline-none [&_a]:text-[var(--md-primary)] [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-[var(--md-outline-strong)] [&_blockquote]:pl-3 [&_blockquote]:text-[var(--md-text-muted)] [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5"
            />
          ) : (
            <textarea
              value={body}
              onChange={(e) => {
                setBody(e.target.value);
                if (attachmentWarning) setAttachmentWarning(null);
              }}
              placeholder="Nachricht schreiben…"
              className="w-full min-h-[220px] sm:min-h-[240px] resize-none bg-transparent px-5 py-4 text-[15px] leading-relaxed text-[var(--md-text)] placeholder:text-[var(--md-text-muted)] focus:outline-none"
            />
          )}

          {initialDraft.quotedText && (
            <div className="mx-5 mb-4">
              <button
                type="button"
                onClick={() => setShowQuoted((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--md-surface-subtle)] border border-[var(--md-outline)] px-3 py-1 text-[11px] font-medium text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-container-high)] cursor-pointer"
              >
                {showQuoted ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
                <span>{showQuoted ? 'Zitierte Nachricht ausblenden' : '⋯ Zitierte Nachricht anzeigen'}</span>
              </button>
              {showQuoted && (
                <div className="mt-2 rounded-2xl bg-[var(--md-surface-subtle)] border-l-2 border-[var(--md-outline-strong)] px-3.5 py-2.5 text-xs text-[var(--md-text-muted)] whitespace-pre-line max-h-48 overflow-y-auto">
                  {initialDraft.quotedText}
                </div>
              )}
            </div>
          )}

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

          {activeSignature.trim() && includeSignature && (
            <div className="mx-5 mb-4 rounded-2xl bg-[var(--md-surface-subtle)] px-3.5 py-2.5 text-xs text-[var(--md-text-muted)] whitespace-pre-line border border-[var(--md-outline)]">
              -- {'\n'}
              {activeSignature.trim()}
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
            <button
              type="button"
              onClick={toggleEditorMode}
              className={`min-h-[34px] inline-flex items-center gap-1 rounded-full border px-3 font-medium cursor-pointer ${
                richMode
                  ? 'bg-[var(--md-primary-container)] border-transparent text-[var(--md-on-primary-container)]'
                  : 'bg-[var(--md-surface)] border-[var(--md-outline)] text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-container-high)]'
              }`}
            >
              <span>{richMode ? 'Formatierung aktiv' : 'Formatieren'}</span>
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
